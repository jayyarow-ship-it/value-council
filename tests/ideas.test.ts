import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { scorecardConfig as config } from "../config/scorecard.ts";
import type { Answer } from "../src/analysts/answer.ts";
import * as ideas from "../src/db/ideas.ts";
import { evaluate, summarize, type Idea, type TrackedPrice } from "../src/ideas/evaluate.ts";
import { analystPlan, describePlan, type NewIdea } from "../src/ideas/plan.ts";
import { scorecardHtml } from "../src/ideas/report.ts";
import { addDays, addMonths } from "../src/lib/dates.ts";
import { JOBS, plist } from "../src/lib/launchd.ts";
import { QuotaExceededError, type PriceProvider } from "../src/prices/provider.ts";

const idea = (over: Partial<Idea> = {}): Idea => ({
  idea_id: "00000000-0000-0000-0000-000000000001", created: "2026-01-01", source: "bulltard", ticker: "X", short: false, opened: "2026-01-01",
  thesis: "t", wrong_if: null, downside: 80, upside: 150, stop_pct: 0.25, gain_target: null, hold_months: 12, memo_id: null, council_id: null, ...over,
});
/** One price a day from 1 January, so the first is the day the idea was logged. */
const days = (...closes: number[]): TrackedPrice[] => closes.map((close, i) => ({ date: addDays("2026-01-01", i), close, adj_close: close, split: 1 }));
const flat = days(...Array(500).fill(100));
const score = (i: Idea, prices: TrackedPrice[], asOf = "2026-01-10") => evaluate(i, prices, flat, config, asOf);

describe("evaluate", () => {
  it("enters at the first close after the idea was logged", () => {
    expect(score(idea(), days(50)).status).toBe("waiting");
    expect(score(idea(), days(50, 100, 110))).toMatchObject({ status: "open", entry: { date: "2026-01-02", price: 100 }, planned: { reason: null, result: expect.closeTo(0.1) } });
  });
  it("exits at the close past the line, not at the line, and tracks the result without it", () => {
    const s = score(idea(), days(1, 100, 70, 160, 90));
    expect(s).toMatchObject({ status: "closed", planned: { reason: "downside", price: 70 }, withoutStop: { reason: "upside", price: 160 } });
    expect(s.planned!.result).toBeCloseTo(-0.3);
    expect(s.withoutStop!.result).toBeCloseTo(0.6);
    expect(s.worst).toBeCloseTo(-0.3);
  });
  it("uses the standard line and gain target when there are no prices", () => {
    const own = idea({ downside: null, upside: null, gain_target: 0.5 });
    expect(score(own, days(1, 100, 76)).levels).toMatchObject({ downside: 75, upside: 150 });
    expect(score(own, days(1, 100, 75)).planned!.reason).toBe("downside");
  });
  it("turns the lines round for a short", () => {
    const short = idea({ short: true, downside: 120, upside: 60 });
    expect(score(short, days(1, 100, 125))).toMatchObject({ planned: { reason: "downside", result: expect.closeTo(-0.25) } });
    expect(score(short, days(1, 100, 55))).toMatchObject({ planned: { reason: "upside", result: expect.closeTo(0.45) } });
  });
  it("doesn't mistake a split for a crash, and counts dividends", () => {
    const prices = days(1, 100, 52).map((p, i) => ({ ...p, adj_close: [0.5, 49, 52][i]!, split: i === 2 ? 2 : 1 }));
    const s = score(idea(), prices);
    expect(s).toMatchObject({ status: "open", planned: { price: 104 } });
    expect(s.planned!.result).toBeCloseTo(52 / 49 - 1);
  });
  it("closes when time runs out and scores each horizon", () => {
    const s = score(idea({ hold_months: 3 }), days(...Array.from({ length: 200 }, (_, i) => 100 + i / 10)), "2026-07-20");
    expect(s.planned).toMatchObject({ reason: "time", date: "2026-04-02" });
    expect(s.horizons.map((h) => h.months)).toEqual([1, 3, 6]);
    expect(s.planned!.benchmark).toBe(0);
  });
  it("leaves the benchmark blank when its prices are missing, and flags a stock that stopped trading", () => {
    const s = evaluate(idea(), days(1, 100, 101), [], config, "2026-03-01");
    expect(s).toMatchObject({ stale: true, planned: { benchmark: null } });
    expect(summarize([{ idea: idea(), score: s }], config)[0]).toMatchObject({ edge: null, beat: null });
  });
  it("scores past calls apart from live ones", () => {
    const past = idea({ created: "2026-12-24" });
    const all = [idea(), past].map((i) => ({ idea: i, score: score(i, days(1, 100, 110)) }));
    expect(summarize(all, config).map((s) => [s.source, s.ideas, s.edge])).toEqual([["bulltard", 1, expect.closeTo(0.1)], ["bulltard (past calls)", 1, expect.closeTo(0.1)]]);
  });
});

it("adds months without spilling into the next", () => {
  expect(["2026-01-31", "2025-08-31"].map((d) => addMonths(d, 1))).toEqual(["2026-02-28", "2025-09-30"]);
  expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
});

describe("exit plans", () => {
  const cases = (bad: number, good: number) => ({ bad_case: { eps: 1, pe: bad, reason: "" }, good_case: { eps: 1, pe: good, reason: "" } }) as Answer;
  it("follows each investor's own way of selling", () => {
    expect(analystPlan("graham", cases(40, 100), 48, config)).toMatchObject({ downside: 40, upside: null, gain_target: 0.5, hold_months: 24 });
    expect(analystPlan("lynch", cases(40, 100), 48, config)).toMatchObject({ downside: 40, upside: 100, hold_months: 60 });
    expect(analystPlan("buffett", cases(40, 100), 48, config)).toMatchObject({ upside: null, gain_target: null, hold_months: null });
  });
  it("ignores cases on the wrong side of the price, and copes with older memos", () => {
    expect(analystPlan("lynch", cases(50, 45), 48, config)).toMatchObject({ downside: null, upside: null });
    expect(analystPlan("lynch", {} as Answer, 48, config)).toMatchObject({ downside: null, upside: null });
  });
  it("reads plainly", () => {
    expect(describePlan(analystPlan("lynch", cases(40, 100), 48, config), 48)).toBe("loss line $40.00 (-17%), target $100.00 (+108%), out after 5 years");
    expect(describePlan(analystPlan("buffett", {} as Answer, 48, config), 48)).toBe("loss line $36.00 (-25%, the standard line), no price target, no time limit");
  });
});

it("page: escapes what was typed in", () => {
  const i = idea({ source: "<script>x" });
  expect(scorecardHtml([{ idea: i, score: score(i, days(1, 100, 110)) }], config, "2026-01-10")).not.toContain("<script");
});

it("schedule: escapes the folder and holds no keys", () => {
  const text = plist(JOBS[0]!, "/Users/a & b/value-council", "/usr/local/bin/node");
  expect(text).toContain("<string>/Users/a &amp; b/value-council</string>");
  expect(text).not.toMatch(/API_KEY|postgres/);
});

describe("database", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const open = async (skip = 0) => {
    const db = new PGlite();
    const files = readdirSync(dir).sort();
    for (const file of files.slice(0, files.length - skip)) await db.exec(readFileSync(new URL(file, dir), "utf8"));
    return db;
  };
  const { idea_id, created, ...blank } = idea();
  const fresh = (over: Partial<NewIdea> = {}): NewIdea => ({ ...blank, ...over });
  const provider = (prices: Record<string, TrackedPrice[]>, asked: string[] = []): PriceProvider => ({
    history: async (ticker) => {
      asked.push(ticker);
      const p = prices[ticker];
      if (!p) throw new QuotaExceededError("full");
      return { closes: p, splits: p.filter((x) => x.split !== 1).map((x) => ({ date: x.date, factor: x.split })), adjusted: p.map((x) => x.adj_close) };
    },
  });
  const quiet = () => {};

  it("asks for the update first", { timeout: 30_000 }, async () => {
    await expect(ideas.requireScorecard(await open(1))).rejects.toThrow("npm run db:push");
  });

  it("logs, scores and alerts once, and never edits an idea", { timeout: 30_000 }, async () => {
    const db = await open();
    await ideas.requireScorecard(db);
    await db.exec("set timezone to 'UTC'");
    const [first] = await ideas.openIdeas(db, [fresh({ source: "graham" })], "2026-01-01");
    expect(await ideas.openIdeas(db, [fresh({ source: "graham" }), fresh({ source: "lynch" })], "2026-01-02")).toHaveLength(1); // graham already holds it
    await ideas.updateTracked(db, provider({ SPY: flat, X: days(1, 100, 70) }), "2026-01-10", quiet);
    const scored = await ideas.scoreIdeas(db, "2026-01-10");
    expect(scored.map((s) => s.score.planned!.reason)).toEqual(["downside", "downside"]);
    expect(ideas.exitAlerts(scored)).toEqual([]); // logged today, so this is history
    const live = scored.map((s) => ({ ...s, idea: { ...s.idea, created: "2026-01-01" } }));
    const [alert] = ideas.exitAlerts(live);
    expect(alert!.message).toBe("X crossed its loss line for graham, at $70.00 on 2026-01-03");
    expect([await ideas.recordAlert(db, alert!.key, alert!.message), await ideas.recordAlert(db, alert!.key, alert!.message)]).toEqual([true, false]);
    expect(await ideas.openIdeas(db, [fresh({ source: "graham", opened: "2026-01-05" })], "2026-01-10")).toHaveLength(1); // the first one has closed

    for (const sql of ["update ideas set downside = 1", "delete from ideas", "truncate ideas cascade"]) await expect(db.query(sql), sql).rejects.toThrow("append-only");
    await ideas.voidIdea(db, first!.id, "typo");
    expect((await ideas.listIdeas(db)).map((i) => i.idea_id)).not.toContain(first!.id);
    await expect(ideas.voidIdea(db, first!.id, "again")).rejects.toThrow("No idea");
  });

  it("keeps scoring with what it has when prices run out", { timeout: 30_000 }, async () => {
    const db = await open();
    for (const ticker of ["X", "Y", "Z"]) await ideas.saveIdea(db, fresh({ ticker }));
    const asked: string[] = [];
    const log: string[] = [];
    await ideas.updateTracked(db, provider({ SPY: flat, X: days(1, 100) }, asked), "2026-01-10", (l) => log.push(l));
    expect(asked).toEqual(["SPY", "X", "Y"]); // stops at the limit
    expect(log.at(-1)).toContain("limit is used up");
    expect((await ideas.scoreIdeas(db, "2026-01-10")).map((s) => s.score.status)).toEqual(["open", "waiting", "waiting"]);
  });
});
