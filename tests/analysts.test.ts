import { readdirSync, readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { analystConfig as config } from "../config/analysts.ts";
import { screenConfig } from "../config/screens.ts";
import { analyze, OutOfBudget, type Assignment, type MemoRecord } from "../src/analysts/analyze.ts";
import { buyBelow, checkSources, normalPe, priceConflict, type Answer, type Claim } from "../src/analysts/answer.ts";
import { Budget, cost, noUsage, typicalCost, worstCase } from "../src/analysts/budget.ts";
import { newsDate } from "../src/analysts/dates.ts";
import { buildFactSheet } from "../src/analysts/facts.ts";
import { priceGap, reportHtml } from "../src/analysts/report.ts";
import * as repo from "../src/db/repo.ts";
import { loadFiling, type Filing } from "../src/filings/load.ts";
import type { ScreenedCompany } from "../src/screens/load.ts";
import { SCREENS } from "../src/screens/run.ts";
import { snapshot } from "./helpers.ts";

const snap = snapshot();
const stock: ScreenedCompany = {
  ticker: "TEST", snapshot: snap, results: Object.values(SCREENS).map((run) => run(snap, screenConfig)),
  company: { ticker: "TEST", cik: 1, name: "Test & Co", sector: "Industrials", industry: null, index_name: null, sic: null, skip_reason: null, shares_out_latest: null, shares_out_filed: null },
};
const filing: Filing = {
  accession: "0000000001-26-000001", cik: 1, form: "10-K", period_end: "2025-12-31", filed: "2026-02-15", url: "https://www.sec.gov/x.htm",
  sections: { "1": "We make “very dull” parts for\nwater pumps in three states.", "7": "Net income included a one-time gain of $1.2 million on the sale of a plant." },
};
const facts = buildFactSheet(stock);
const assignment: Assignment = { ticker: "TEST", price: 80, priceDate: "2026-03-01", facts, filing, splitSinceFiling: false, asOf: "2026-03-02" };
const model = config.models.sonnet;

const claim = (over: Partial<Claim>): Claim => ({ id: "c1", statement: "s", source: "item_7", quote: "", reference: "", ...over });
const answer = (over: Partial<Answer> = {}): Answer => ({
  verdict: "WATCH", conviction: 3, thesis: "Fine [c1].", earnings_quality: { latest_year_repeatable: "no", explanation: "A gain [c1]", normal_eps: null, normal_eps_claim: "" },
  max_pe: null, max_pe_reason: "Too uncertain", waiting_for: "nothing", open_question: "",
  bad_case: { eps: 1, pe: 8, reason: "Orders fall" }, good_case: { eps: 3, pe: 15, reason: "Orders rise" }, wrong_if: "Two years of falling sales",
  key_risks: ["Debt"], what_would_change_my_mind: "A lower price",
  claims: [claim({ quote: "included a one-time gain of $1.2 million" })], memo_md: "**Dull** business [c1].", ...over,
});
const message = (over: Partial<Anthropic.Message> = {}, body: unknown = answer()) => ({
  id: "m", type: "message", role: "assistant", model: model.id, stop_reason: "end_turn", stop_sequence: null, stop_details: null,
  content: [{ type: "text", text: JSON.stringify(body), citations: null }],
  usage: { input_tokens: 1000, output_tokens: 2000, cache_creation_input_tokens: 10_000, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
  ...over,
}) as unknown as Anthropic.Message;
const ONE_CALL = (1000 * 2 + 10_000 * 2.5 + 2000 * 10) / 1e6 + 0.01;
const run = (send: any, budget = new Budget(5)) => analyze(send, "graham", assignment, model, config, budget);

describe("fact sheet", () => {
  it("gives every number an id, including the ratios the model must not work out", () => {
    expect(facts.facts.get("eps.2025-12-31")!.value).toBe("$10.00");
    expect(facts.facts.get("roe.2025-12-31")!.value).toBe("20.0%");
    expect(facts.facts.get("revenue_change.2025-12-31")!.value).toBe("15.0%");
    expect(facts.facts.get("owner_earnings.2025-12-31")!.value).toBe("$1,000M");
    expect(facts.facts.get("pe.2025-12-31")!.value).toBe("8.0");
    expect(facts.facts.get("G6.pe_3yr")!.value).toBe("9.14"); // 80 over the average of 10, 8.70 and 7.56
    for (const { id, value } of facts.facts.values()) {
      expect(facts.text).toContain(`[${id}]`);
      expect(value).not.toMatch(/NaN|null|undefined|Infinity/);
    }
  });
  it("leaves out figures that are missing", () => {
    const thin = snapshot({ marketCap: null }, { gross_profit: null, total_equity: -5e9 });
    const sheet = buildFactSheet({ ...stock, snapshot: thin, results: [] });
    for (const id of ["market_cap", "gross_margin.2025-12-31", "roe.2025-12-31"]) expect(sheet.facts.has(id)).toBe(false);
  });
});

describe("checkSources", () => {
  const news = [
    { url: "https://n.com/new", title: "New", page_age: "February 1, 2026" }, { url: "https://n.com/old", title: "Old", page_age: "June 1, 2025" },
    { url: "https://n.com/undated", title: "Undated", page_age: null },
  ];
  const check = (c: Partial<Claim>, over: Partial<Answer> = {}) =>
    checkSources(answer({ claims: [claim(c)], ...over }), { sections: filing.sections, facts: facts.facts, news, asOf: "2026-03-02", maxNewsAgeDays: 90 })[0]!;

  it.each<[string, Partial<Claim>, "ok" | "unsure" | "bad", RegExp]>([
    ["an exact quote", { quote: "included a one-time gain of $1.2 million" }, "ok", /Item 7/],
    ["different punctuation and line breaks", { source: "item_1", quote: '"very dull" parts for water pumps' }, "ok", /Item 1/],
    ["the right words credited to the wrong item", { source: "item_1", quote: "a one-time gain of $1.2 million" }, "ok", /not Item 1 as cited/],
    ["a changed number", { quote: "included a one-time gain of $1.3 million" }, "bad", /not in the 10-K/],
    ["a made-up quote", { quote: "we expect growth to continue forever" }, "bad", /not in the 10-K/],
    ["a quote too short to mean anything", { quote: "net income" }, "bad", /too short/],
    ["a fact", { source: "data", reference: "eps.2025-12-31" }, "ok", /\$10\.00/],
    ["an unknown fact", { source: "data", reference: "ebitda" }, "bad", /not on the fact sheet/],
    ["recent news", { source: "news", reference: "https://n.com/new" }, "ok", /2026-02-01/],
    ["old news", { source: "news", reference: "https://n.com/old" }, "bad", /Older than 90/],
    ["undated news", { source: "news", reference: "https://n.com/undated" }, "unsure", /couldn't be confirmed/],
    ["a link it never saw", { source: "news", reference: "https://n.com/fake" }, "bad", /not in the search results/],
  ])("%s", (_, c, status, note) => {
    expect(check(c)).toMatchObject({ status, note: expect.stringMatching(note) });
  });

  it("flags claim ids with no source, and a memo with no sources", () => {
    const ctx = { sections: filing.sections, facts: facts.facts, news, asOf: "2026-03-02", maxNewsAgeDays: 90 };
    expect(checkSources(answer({ memo_md: "Good [c1, c9]" }), ctx)).toContainEqual(expect.objectContaining({ claim: "c9", status: "bad" }));
    const bare = answer({ claims: [], memo_md: "Trust me", thesis: "", earnings_quality: { latest_year_repeatable: "yes", explanation: "", normal_eps: null, normal_eps_claim: "" } });
    expect(checkSources(bare, ctx)).toEqual([expect.objectContaining({ claim: "memo", status: "bad" })]);
  });
});

describe("newsDate", () => {
  it.each<[string | null, string, string | null]>([
    ["October 13, 2026", "https://n.com/a", "2026-10-13"],
    ["2026-10-13T12:00:00Z", "https://n.com/a", "2026-10-13"],
    ["2 weeks ago", "https://n.com/a", "2026-12-09"],
    [null, "https://www.nasdaq.com/press-release/azz-second-quarter-results-2026-10-13", "2026-10-13"],
    [null, "https://www.morningstar.com/news/pr-newswire/20261013da71287/azz-results", "2026-10-13"],
    [null, "https://www.fool.com/earnings/call-transcripts/2026/10/14/azz-transcript/", "2026-10-14"],
    [null, "https://www.benzinga.com/news/26/10/62361597/full-transcript", "2026-10-01"],
    [null, "https://www.stocktitan.net/news/AZZ/", null],
    [null, "https://www.sec.gov/Archives/edgar/data/0000008947/000000894726000188/exhibit991q2fy27.htm", null],
    ["yesterday", "https://n.com/2027/10/14/a", null],
    [null, "https://n.com/2026-02-31-story", null],
  ])("%s, %s", (page_age, url, date) => expect(newsDate({ page_age, url, title: "" }, "2026-12-23")).toBe(date));
  it.each<[string, string | null]>([
    ["October 22, 2026 - EX-99.1 - 8-K: Current report", "2026-10-22"],
    ["BUCKLE INC (Form: 10-Q, Received: 09/10/2026 14:56:22)", "2026-09-10"],
    ["Special Dividends December 2026: Dillard's $35", null],
    ["Dividend payable January 29, 2027", null],
    ["BUCKLE INC - Form 8-K - FY2026", null],
  ])("title: %s", (title, date) => expect(newsDate({ page_age: null, url: "https://n.com/a", title }, "2026-12-23")).toBe(date));
});

describe("normalPe", () => {
  const quote = "adjusted earnings per share (non-GAAP) $ 187,122 $ 6.19 $ 156,802";
  const pe = (eps: number | null, c: Partial<Claim> = { quote }, splitSinceFiling = false, status: "ok" | "bad" = "ok") =>
    normalPe(answer({ claims: [claim(c)], earnings_quality: { latest_year_repeatable: "no", explanation: "", normal_eps: eps, normal_eps_claim: "c1" } }),
      [{ claim: "c1", status, note: "" }], { price: 126.13, facts: facts.facts, splitSinceFiling });
  it("divides the price by a figure found in the source", () => {
    expect(pe(6.19)).toBeCloseTo(20.38);
    expect(pe(10, { source: "data", reference: "eps.2025-12-31" })).toBeCloseTo(12.61);
  });
  it("gives nothing for a figure it can't confirm", () => {
    expect(pe(7)).toBeNull();
    expect(pe(null)).toBeNull();
    expect(pe(6.19, { quote }, false, "bad")).toBeNull();
    expect(pe(6.19, { quote }, true)).toBeNull(); // the stock split after the filing
    expect(pe(7.3, { source: "news", reference: "https://n.com/a" })).toBeNull();
  });
});

describe("buy-below price", () => {
  it("is the highest P/E times normal earnings", () => {
    expect(buyBelow(answer({ max_pe: 15 }), 20, 100)).toBeCloseTo(75);
    expect(buyBelow(answer({ max_pe: null }), 20, 100)).toBeNull();
    expect(buyBelow(answer({ max_pe: 0 }), 20, 100)).toBeNull();
    expect(buyBelow(answer({ max_pe: 15 }), null, 100)).toBeNull();
  });
  it.each<[Partial<Answer>, number | null, boolean]>([
    [{ verdict: "BUY_ZONE" }, 90, true],
    [{ verdict: "BUY_ZONE" }, 110, false],
    [{ verdict: "WATCH", waiting_for: "price" }, 110, true],
    [{ verdict: "WATCH", waiting_for: "price" }, 90, false],
    [{ verdict: "WATCH", waiting_for: "question" }, 110, false],
    [{ verdict: "PASS" }, 110, false],
    [{ verdict: "BUY_ZONE" }, null, false],
  ])("%o with a limit of %s and a price of 100 -> conflict %s", (over, below, conflict) =>
    expect(priceConflict(answer(over), below, 100) !== null).toBe(conflict));
  it("says how far away the price is", () => {
    expect(priceGap(80, 100)).toBe("buy below $80.00, today's price is 25% above that");
    expect(priceGap(125, 100)).toBe("buy below $125.00, today's price is 20% below that");
    expect(priceGap(100, 100.2)).toContain("about there");
  });
  it("comes out of a full memo", async () => {
    const memo = await run(async () => message({}, answer({
      claims: [claim({ source: "data", reference: "eps.2025-12-31" })], max_pe: 12, waiting_for: "price",
      earnings_quality: { latest_year_repeatable: "yes", explanation: "", normal_eps: 10, normal_eps_claim: "c1" },
    })));
    expect(memo).toMatchObject({ normal_pe: 8, buy_below: 120 });
    const html = reportHtml(stock, filing, [], [memo], "2026-03-02");
    expect(html).toContain("Buy below $120.00, today's price is 33% below that.");
    expect(html).toContain("already within this analyst&#39;s limit");
  });
});

describe("analyze", () => {
  it("returns a checked memo and counts what it cost", async () => {
    const send = vi.fn(async () => message());
    const budget = new Budget(5);
    const memo = await run(send, budget);
    expect(memo).toMatchObject({ answer: { verdict: "WATCH" }, checks: [{ claim: "c1", status: "ok" }], error: null, accession: filing.accession });
    expect(memo.cost_usd).toBeCloseTo(ONE_CALL);
    expect(budget.spent).toBeCloseTo(ONE_CALL);
  });

  it("gives the model web search and nothing else, and shares the filing between analysts", async () => {
    const seen: any[] = [];
    const send = async (params: any) => (seen.push(params), message());
    await analyze(send, "graham", assignment, model, config, new Budget(5));
    await analyze(send, "buffett", assignment, model, config, new Budget(5));
    const [a, b] = seen;
    expect(a.tools).toEqual([expect.objectContaining({ name: "web_search", max_uses: 3 })]);
    for (const part of ["system", "tools", "output_config"]) expect(a[part]).toEqual(b[part]);
    expect(a.messages[0].content[0]).toEqual(b.messages[0].content[0]);
    expect(a.messages[0].content[0].cache_control).toBeDefined();
    expect(a.messages[0].content[1]).not.toEqual(b.messages[0].content[1]);
    expect(JSON.stringify(a.output_config.format)).not.toMatch(/"(minimum|maximum|oneOf)"/); // the API rejects these
  });

  it("resumes a paused search and keeps the links found before the pause", async () => {
    const found = [{ type: "web_search_tool_result", tool_use_id: "t", content: [{ type: "web_search_result", url: "https://n.com/a", title: "A", page_age: "February 1, 2026", encrypted_content: "" }] }];
    const calls: any[] = [];
    const replies = [message({ stop_reason: "pause_turn", content: found as any }), message({}, answer({ claims: [claim({ source: "news", reference: "https://n.com/a" })] }))];
    const memo = await run(async (p: any) => (calls.push(p), replies[calls.length - 1]!));
    expect(memo.checks).toEqual([expect.objectContaining({ claim: "c1", status: "ok" })]);
    expect(calls[1].messages.at(-1)).toEqual({ role: "assistant", content: found });
    expect(memo.cost_usd).toBeCloseTo(2 * ONE_CALL);
  });

  it.each<[string, () => Anthropic.Message]>([
    ["cut-off JSON", () => message({ content: [{ type: "text", text: '{"verdict":' }] as any })],
    ["a made-up verdict", () => message({}, { ...answer(), verdict: "STRONG_BUY" })],
    ["an impossible conviction", () => message({}, { ...answer(), conviction: 9 })],
    ["a refusal", () => message({ stop_reason: "refusal" })],
    ["an answer that ran out of room", () => message({ stop_reason: "max_tokens" })],
    ["no text", () => message({ content: [] })],
  ])("retries once after %s, then records the failure and its cost", async (_, bad) => {
    const send = vi.fn(async () => bad());
    const memo = await run(send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(memo).toMatchObject({ answer: null, error: expect.any(String) });
    expect(memo.cost_usd).toBeCloseTo(2 * ONE_CALL);
    const second = vi.fn().mockResolvedValueOnce(bad()).mockResolvedValueOnce(message());
    expect((await run(second)).answer).not.toBeNull();
  });

  it("won't start a memo that could pass the limit", async () => {
    const send = vi.fn(async () => message());
    await expect(run(send, new Budget(0.1))).rejects.toThrow(OutOfBudget);
    expect(send).not.toHaveBeenCalled();
  });

  it("logs a memo that ran out of budget part-way", async () => {
    const worst = worstCase(20_000, model, config);
    const memo = await run(async () => message({ stop_reason: "max_tokens" }), new Budget(worst));
    expect(memo).toMatchObject({ answer: null, error: expect.stringContaining("limit") });
    expect(memo.cost_usd).toBeCloseTo(ONE_CALL);
  });

  it("stops the run on a bad key but only loses one memo to a busy server", async () => {
    const fail = (status: number) => async () => { throw Anthropic.APIError.generate(status, { error: { message: "no" } }, "no", new Headers()); };
    await expect(run(fail(401))).rejects.toThrow();
    await expect(run(fail(400))).rejects.toThrow();
    expect(await run(fail(529))).toMatchObject({ answer: null, cost_usd: 0 });
  });
});

it("cost: known usage, and a worst case above the typical one", () => {
  expect(cost({ ...noUsage(), input: 1e6, output: 1e6, searches: 100 }, model, config.search)).toBeCloseTo(13);
  const chars = 300_000;
  expect(typicalCost(chars, model, config, 1)).toBeLessThan(worstCase(chars, model, config));
  expect(typicalCost(chars, model, config, 3)).toBeLessThan(config.maxSpend);
});

const memoRecord = (over: Partial<Answer> = {}): MemoRecord => ({
  ticker: "TEST", analyst: "graham", model: model.id, answer: answer(over), checks: [{ claim: "c1", status: "ok", note: "Found" }], normal_pe: null, buy_below: null, fact_sheet: "f",
  price: 80, price_date: "2026-03-01", accession: filing.accession, usage: noUsage(), cost_usd: 0.1, error: null,
});

it("report: shows the sources and lets nothing from a filing or web page run", () => {
  const nasty = `Hi [y](javascript:alert(1)) [ok](https://ok.com) <b onclick=alert(1)>\n\n<script>alert(1)</script> [x](javascript:alert(1)) ![i](https://evil.com/t.png) [ok](https://ok.com) <img src=x onerror=alert(1)> [c1]`;
  const memo = memoRecord({ memo_md: nasty, thesis: nasty, claims: [claim({ source: "news", statement: nasty, reference: 'javascript:alert(1)' })] });
  const html = reportHtml(stock, filing, ["1A"], [memo, { ...memoRecord(), analyst: "lynch", answer: null, error: "busy" }], "2026-03-02");
  expect(html).not.toMatch(/<script|<img|href="javascript/);
  expect(html).toContain('<a href="https://ok.com">ok</a>');
  expect(html).toContain('<a href="#graham-c1">c1</a>');
  for (const text of ["Test &amp; Co", "Not read: Item 1A", "No memo: busy", "Idea generation, not investment advice."]) expect(html).toContain(text);
});

describe("database", () => {
  const open = async () => {
    const db = new PGlite();
    const dir = new URL("../supabase/migrations/", import.meta.url);
    for (const file of readdirSync(dir).sort()) await db.exec(readFileSync(new URL(file, dir), "utf8"));
    return db;
  };
  it("logs memos that can't be changed, and downloads each filing once", { timeout: 30_000 }, async () => {
    const db = await open();
    const runId = await repo.startAnalystRun(db, { model: model.id });
    await repo.saveMemo(db, runId, memoRecord());
    await repo.saveMemo(db, runId, { ...memoRecord(), analyst: "lynch", answer: null, checks: [], error: "busy" });
    const { rows } = await db.query<any>("select analyst, verdict, conviction, memo_json, checks, error, created_at from memos order by analyst");
    expect(rows).toEqual([
      expect.objectContaining({ analyst: "graham", verdict: "WATCH", conviction: 3, memo_json: { ...answer(), normal_pe: null, buy_below: null }, error: null, created_at: expect.any(Date) }),
      expect.objectContaining({ analyst: "lynch", verdict: null, memo_json: null, error: "busy" }),
    ]);
    for (const sql of ["update memos set verdict = 'BUY_ZONE'", "delete from memos", "truncate memos cascade", "delete from analyst_runs", "truncate analyst_runs cascade"]) {
      await expect(db.query(sql), sql).rejects.toThrow("append-only");
    }
    await expect(repo.saveMemo(db, runId, memoRecord())).rejects.toThrow("unique");

    const document = vi.fn(async () => "<p>nothing</p>");
    const { cik, sections, ...ref } = filing;
    const edgar = { latestAnnualReport: async () => ref, document };
    const first = await loadFiling(db, edgar, cik);
    expect(await loadFiling(db, edgar, cik)).toEqual(first);
    expect(document).toHaveBeenCalledTimes(1);
  });
});
