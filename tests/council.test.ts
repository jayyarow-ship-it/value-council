import { readdirSync, readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { analystConfig } from "../config/analysts.ts";
import { councilConfig as config } from "../config/council.ts";
import type { MemoRecord } from "../src/analysts/analyze.ts";
import type { Answer } from "../src/analysts/answer.ts";
import { Budget, noUsage } from "../src/analysts/budget.ts";
import { ANALYSTS, type AnalystName } from "../src/analysts/prompts.ts";
import { chair, chairMaterial, chairPick, checkBrief, mapReferences, unknownFigures, type ChairAnswer, type StockBrief } from "../src/council/chair.ts";
import { rank, type StoredMemo } from "../src/council/rank.ts";
import { councilHtml } from "../src/council/report.ts";
import * as repo from "../src/db/repo.ts";

type Plan = [verdict: Answer["verdict"], buyBelow: number | null] | null;
const memo = (ticker: string, analyst: AnalystName, price: number, plan: Plan): MemoRecord & StoredMemo => ({
  memo_id: "00000000-0000-0000-0000-000000000000", run_id: ticker === "GNTX" ? "run1" : "run2",
  ticker, analyst, model: "m", price, price_date: "2026-12-23", accession: "a", usage: noUsage(), cost_usd: 0.1,
  fact_sheet: `${ticker} & Co (${ticker})\n[eps.2026-02-01] Diluted EPS: $13.26`, error: plan ? null : "busy",
  normal_pe: plan ? 12 : null, buy_below: plan?.[1] ?? null,
  checks: [{ claim: "c1", status: "ok", note: "" }, { claim: "c2", status: "bad", note: "" }],
  answer: plan && {
    verdict: plan[0], conviction: 3, thesis: "Fine [c1].", key_risks: ["Debt"], what_would_change_my_mind: "x", memo_md: "Sales were $486.9 million [c1].",
    earnings_quality: { latest_year_repeatable: "no", explanation: "e", normal_eps: 7.49, normal_eps_claim: "c1" },
    bad_case: { eps: 1, pe: 8, reason: "Orders fall" }, good_case: { eps: 3, pe: 15, reason: "Orders rise" }, wrong_if: "Two years of falling sales", max_pe: 10, max_pe_reason: "r", waiting_for: "nothing", open_question: "",
    claims: [{ id: "c1", statement: "s", source: "data", quote: "", reference: "" }, { id: "c2", statement: "s", source: "data", quote: "", reference: "" }],
  },
});
const stock = (ticker: string, price: number, plans: Plan[]) => plans.map((p, i) => memo(ticker, ANALYSTS[i]!, price, p));
// The real run of 24 December.
const memos = [
  ...stock("BOOT", 132.25, [["WATCH", 78.13], ["WATCH", 117.6], ["WATCH", 110.25]]),
  ...stock("GNTX", 19.69, [["BUY_ZONE", 20.88], ["WATCH", 17.4], ["WATCH", 17.4]]),
  ...stock("LULU", 91.71, [["WATCH", 74.9], ["WATCH", 74.9], ["PASS", null]]),
];
const ranked = rank(memos);

const brief = (ticker: string, over: Partial<StockBrief> = {}): StockBrief => ({
  ticker, headline: "A steady business", summary: "Sales were $486.9 million [graham c1].", disagreement: "d", key_assumption: "k", assumption_holds: "unclear", next_step: "n", ...over,
});
const answer = (over: Partial<ChairAnswer> = {}): ChairAnswer => ({ overview: "Little stands out.", pick: null, stocks: ["GNTX", "BOOT", "LULU"].map((t) => brief(t)), ...over });
const message = (body: unknown = answer(), over: Partial<Anthropic.Message> = {}) => ({
  stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(body) }], usage: { input_tokens: 10_000, output_tokens: 5000 }, ...over,
}) as unknown as Anthropic.Message;
const model = analystConfig.models.opus;
const ONE_CALL = (10_000 * 4 + 5000 * 20) / 1e6;
const run = (send: any, budget = new Budget(1.5)) => chair(send, ranked, model, config, budget);

describe("rank", () => {
  it("puts the stock an analyst would buy first, then the closest", () => {
    expect(ranked.map((r) => [r.ticker, r.under])).toEqual([["GNTX", 1], ["BOOT", 0], ["LULU", 0]]);
    expect(ranked[0]!.averageDrop).toBeCloseTo((0 + 2 * (1 - 17.4 / 19.69)) / 3);
    expect(ranked[0]!.name).toBe("GNTX & Co");
  });
  it("counts a pass, a failed memo and a missing one as no price", () => {
    const [r] = rank([memo("X", "graham", 10, ["PASS", 50]), memo("X", "lynch", 10, null)]);
    expect(r).toMatchObject({ under: 0, averageDrop: 1 });
    expect(r!.votes.map((v) => v.buyBelow)).toEqual([null, null, null]);
  });
  it("uses a newer price, so a stock that has fallen moves up", () => {
    const [first] = rank(memos, new Map([["BOOT", { price: 78, date: "2027-01-05" }], ["GNTX", { price: 1, date: "2026-12-01" }]]));
    expect(first).toMatchObject({ ticker: "BOOT", price: 78, priceDate: "2027-01-05", under: 3, averageDrop: 0 });
    expect(rank(memos, new Map([["GNTX", { price: 1, date: "2026-12-01" }]])).find((r) => r.ticker === "GNTX")!.price).toBe(19.69); // older than the memo
    const text = chairMaterial([first!], 1);
    expect(text).toContain("Price $78.00 on 2027-01-05");
    expect(text).toContain("Written with a price of $132.25 on 2026-12-23. The price has moved since");
  });
  it("puts more buyers ahead of a smaller gap", () => {
    const order = rank([...stock("A", 100, [["WATCH", 99], ["WATCH", 99], ["WATCH", 99]]), ...stock("B", 100, [["BUY_ZONE", 101], ["PASS", null], ["PASS", null]])]);
    expect(order.map((r) => r.ticker)).toEqual(["B", "A"]);
  });
});

describe("checks on the brief", () => {
  it("reads every form of reference", () => {
    const seen: unknown[] = [];
    mapReferences("a [graham c3, c4] b [lynch c1; buffett c2] c [c9] d", (refs) => (seen.push(refs), ""));
    expect(seen).toEqual([
      [{ analyst: "graham", claim: "c3" }, { analyst: "graham", claim: "c4" }],
      [{ analyst: "lynch", claim: "c1" }, { analyst: "buffett", claim: "c2" }],
    ]);
  });
  it("spots figures that aren't in the memos but allows rounding", () => {
    const material = "Price $19.69, sales $1,234.5M, year 2026";
    expect(unknownFigures("$19.69, about $19.7 or $20, $1,234.5M in 2026, over 10 years [graham c55]", material)).toEqual([]);
    expect(unknownFigures("It fell 37% to $18.20.", material)).toEqual(["37", "18.20"]);
  });
  it("reports made-up claims, failed sources and missing citations against the right stock", () => {
    const problems = checkBrief(answer({ stocks: [
      brief("GNTX", { summary: "Up 41% [graham c1, c8]." }), brief("BOOT", { summary: "Fine [lynch c2]." }), brief("LULU", { summary: "Trust me." }),
    ] }), ranked, 5);
    expect(problems).toEqual({
      GNTX: ["41 is not in the memos", "graham c8 doesn't exist"],
      BOOT: ["the source for lynch c2 failed its check"],
      LULU: ["no claims are cited"],
    });
  });
});

it("accepts only a pick that was written up and meets a limit", () => {
  const pick = (ticker: string | null, stocks = answer().stocks) => chairPick(answer({ pick: ticker, stocks }), ranked)?.ticker;
  expect(pick("GNTX")).toBe("GNTX");
  for (const none of [pick(null), pick("BOOT"), pick("KO"), pick("GNTX", [brief("BOOT")])]) expect(none).toBeUndefined();
  expect(checkBrief(answer({ pick: "BOOT" }), ranked, 5)[""]![0]).toContain("the pick, BOOT");
});

describe("chair", () => {
  it("shows the chair the ranking, both earnings figures and which sources failed", () => {
    const text = chairMaterial(ranked, 2);
    for (const part of ["1. GNTX, today $19.69, 1 of 3 analysts", "diluted earnings per share $13.26", "Normal earnings per share: $7.49 [c1]", "c2 (data, source failed)", "Write the brief on GNTX, BOOT."]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain('<stock ticker="LULU"');
    expect(text).toContain("3. LULU"); // still in the ranking
  });
  it("gives the chair no tools, keeps code's order and counts the cost", async () => {
    const send = vi.fn(async (_: any) => message(answer({ stocks: ["LULU", "GNTX", "BOOT"].map((t) => brief(t)) })));
    const result = await run(send);
    expect(send.mock.calls[0]![0].tools).toBeUndefined();
    expect(JSON.stringify(send.mock.calls[0]![0].output_config.format)).not.toMatch(/"(minimum|maximum|oneOf)"/);
    expect(result.answer!.stocks.map((s) => s.ticker)).toEqual(["GNTX", "BOOT", "LULU"]);
    expect(result).toMatchObject({ error: null, problems: {} });
    expect(result.cost_usd).toBeCloseTo(ONE_CALL);
  });
  it.each<[string, () => Anthropic.Message]>([
    ["a missing stock", () => message(answer({ stocks: [brief("GNTX")] }))],
    ["an extra stock", () => message(answer({ stocks: ["GNTX", "BOOT", "LULU", "KO"].map((t) => brief(t)) }))],
    ["a refusal", () => message(answer(), { stop_reason: "refusal" })],
  ])("retries once after %s, then records the failure", async (_, bad) => {
    const send = vi.fn(async () => bad());
    expect(await run(send)).toMatchObject({ answer: null, error: expect.any(String) });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("won't start if it could pass the limit, and stops on a bad key", async () => {
    const send = vi.fn(async () => message());
    await expect(run(send, new Budget(0.1))).rejects.toThrow("limit");
    expect(send).not.toHaveBeenCalled();
    await expect(run(async () => { throw Anthropic.APIError.generate(401, { error: { message: "no" } }, "no", new Headers()); })).rejects.toThrow();
  });
});

it("page: links claims to the memos, shows problems and escapes everything", async () => {
  const nasty = answer({ overview: "<script>x</script>", stocks: [brief("GNTX", { summary: "Up 41% <b>now</b> [graham c1]" }), brief("BOOT"), brief("LULU")] });
  const html = councilHtml(ranked, await run(async () => message(nasty)), new Map([["run1", "2026-12-24-run1"]]), "2026-12-24");
  expect(html).not.toMatch(/<script|<b>now/);
  expect(html).toContain('<a href="2026-12-24-run1/GNTX.html#graham-c1">Graham c1</a>');
  expect(html).not.toContain("BOOT.html");
  for (const part of ["41 is not in the memos", "Buy zone, $20.88", "GNTX &amp; Co", "Idea generation, not investment advice."]) expect(html).toContain(part);
  expect(councilHtml(ranked, { ...(await run(async () => message({}))) }, new Map(), "2026-12-24")).toContain("No brief:");
});

describe("database", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const files = readdirSync(dir).sort();
  const open = async (skip = 0) => {
    const db = new PGlite();
    for (const file of files.slice(0, files.length - skip)) await db.exec(readFileSync(new URL(file, dir), "utf8"));
    return db;
  };
  const names = (loaded: { memos: StoredMemo[] }) => [...new Set(loaded.memos.map((m) => m.ticker))];

  it("asks for the update before anything is spent", { timeout: 30_000 }, async () => {
    await expect(repo.loadMemos(await open(2), 30)).rejects.toThrow("npm run db:push");
  });

  it("combines the latest memos across runs", { timeout: 30_000 }, async () => {
    const db = await open();
    expect((await repo.loadMemos(db, 30)).memos).toEqual([]);
    const save = async (list: MemoRecord[]) => {
      const run = await repo.startAnalystRun(db, {});
      for (const m of list) await repo.saveMemo(db, run, m);
      return run;
    };
    const old = await save(memos);
    const newer = await save([...stock("GNTX", 19, [["PASS", null], null]), ...stock("KO", 70, [["WATCH", 60]])]);
    const { memos: all } = await repo.loadMemos(db, 30);
    expect(names({ memos: all })).toEqual(["BOOT", "GNTX", "KO", "LULU"]);
    const gentex = Object.fromEntries(all.filter((m) => m.ticker === "GNTX").map((m) => [m.analyst, m]));
    expect(gentex.graham).toMatchObject({ run_id: newer, buy_below: null, price: 19 });
    expect(gentex.lynch).toMatchObject({ run_id: old, buy_below: 17.4 }); // the newer one failed
    expect(names(await repo.loadMemos(db, 30, old.slice(0, 8)))).toEqual(["BOOT", "GNTX", "LULU"]);
    expect((await repo.loadMemos(db, 30, "zzzz")).memos).toEqual([]);

    // Too old, or from before buy-below prices.
    await db.exec("alter table memos disable trigger append_only; update memos set created_at = now() - interval '31 days' where ticker = 'BOOT'; update memos set memo_json = memo_json - 'buy_below' where ticker = 'LULU'");
    expect(names(await repo.loadMemos(db, 30))).toEqual(["GNTX", "KO"]);
  });

  it("uses the latest price and leaves out overtaken memos", { timeout: 30_000 }, async () => {
    const db = await open();
    await repo.saveUniverse(db, ["BOOT", "GNTX", "LULU"].map((ticker, i) => ({ ticker, cik: i + 1, name: ticker, sector: null, industry: null, index_name: null })));
    const run = await repo.startAnalystRun(db, {});
    for (const m of memos) await repo.saveMemo(db, run, m);
    await repo.savePrices(db, "GNTX", [{ date: "2026-12-23", close: 19.69 }, { date: "2027-01-05", close: 17 }], [{ date: "2020-01-01", factor: 2 }]);
    await repo.savePrices(db, "BOOT", [{ date: "2027-01-05", close: 66 }], [{ date: "2027-01-04", factor: 2 }]);
    await db.exec("insert into fundamentals_annual (cik, period_end, fiscal_year, filed) values (3, '2027-01-01', 2026, '2027-01-02')");
    const { memos: kept, latest, leftOut } = await repo.loadMemos(db, 30);
    expect(names({ memos: kept })).toEqual(["GNTX"]);
    expect(latest.get("GNTX")).toEqual({ price: 17, date: "2027-01-05" });
    expect(leftOut).toEqual([expect.stringMatching(/^BOOT: .*split/), expect.stringMatching(/^LULU: .*annual report/)]);
    expect(rank(kept, latest)[0]).toMatchObject({ under: 3 });
  });

  it("saves a brief that can't be changed", { timeout: 30_000 }, async () => {
    const db = await open();
    const runId = await repo.startAnalystRun(db, {});
    for (const m of memos) await repo.saveMemo(db, runId, m);
    const stored = rank((await repo.loadMemos(db, 30)).memos);
    expect(chairMaterial(stored, 5)).toBe(chairMaterial(ranked, 5));
    await repo.saveCouncil(db, null, config, stored, await run(async () => message()));
    await repo.saveCouncil(db, runId, config, stored, await run(async () => message({})));
    const { rows } = await db.query<any>("select c.run_id, c.overview, s.ticker, s.rank, s.brief->>'headline' as headline, cardinality(memo_ids) as memos from councils c join shortlist s using (council_id) order by c.created_at, s.rank");
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({ run_id: null, overview: "Little stands out.", ticker: "GNTX", rank: 1, headline: "A steady business", memos: 3 });
    expect(rows[3]).toMatchObject({ run_id: runId, overview: null, headline: null });
    for (const sql of ["update shortlist set rank = 1", "delete from councils", "truncate councils cascade"]) await expect(db.query(sql), sql).rejects.toThrow("append-only");
  });
});
