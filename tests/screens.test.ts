import { describe, expect, it } from "vitest";
import { screenConfig as config } from "../config/screens.ts";
import { buffett, intrinsicValue } from "../src/screens/buffett.ts";
import { graham, netNet } from "../src/screens/graham.ts";
import { categorize, epsGrowth, lynch } from "../src/screens/lynch.ts";
import { profitJump } from "../src/screens/one-off.ts";
import { funnel, ineligible } from "../src/screens/run.ts";
import type { Snapshot } from "../src/screens/snapshot.ts";
import type { FundamentalYear } from "../src/types.ts";
import { goodYear, outcome, snapshot } from "./helpers.ts";

type Case = [id: string, what: string, status: string, s: Snapshot];
const withYears = (edit: (y: FundamentalYear, i: number) => FundamentalYear, count = 14) => {
  const s = snapshot({}, {}, count);
  return { ...s, years: s.years.map(edit) };
};
const eps = (values: (number | null)[]) => withYears((y, i) => ({ ...y, eps_diluted: i < values.length ? values[i]! : y.eps_diluted }));

describe("Graham", () => {
  it("passes a stock that meets every rule", () => {
    expect(graham(snapshot(), config)).toMatchObject({ passed: true, score: 100 });
  });
  it.each<Case>([
    ["G1", "revenue at the limit", "pass", snapshot({}, { revenue: 2e9 })],
    ["G1", "revenue under the limit", "fail", snapshot({}, { revenue: 1.99e9 })],
    ["G1", "no revenue", "not_evaluated", snapshot({}, { revenue: null })],
    ["G2", "current ratio under 2", "fail", snapshot({}, { current_assets: 2.9e9 })],
    ["G2", "debt above net current assets", "fail", snapshot({}, { lt_debt: 2.6e9 })],
    ["G2", "unknown debt", "not_evaluated", snapshot({}, { lt_debt: null })],
    ["G3", "one loss in ten years", "fail", eps([10, 9, 8, 7, 6, 5, 4, 3, 2, -0.1])],
    ["G3", "a loss eleven years ago", "pass", eps([10, 9, 8, 7, 6, 5, 4, 3, 2, 1, -1])],
    ["G3", "nine good years on record", "not_evaluated", snapshot({}, {}, 9)],
    ["G3", "a short record with a loss", "fail", withYears((y, i) => (i === 2 ? { ...y, eps_diluted: -1 } : y), 5)],
    ["G4", "a skipped dividend", "fail", withYears((y, i) => (i === 4 ? { ...y, dividends_per_share: 0 } : y))],
    ["G4", "no per-share figure but cash paid", "pass", withYears((y) => ({ ...y, dividends_per_share: null }))],
    ["G4", "leftover payments after a cut", "fail", snapshot({}, { dividends_per_share: 0, dividends_paid: 700_000 })],
    ["G5", "growth under a third", "fail", withYears((y, i) => ({ ...y, eps_diluted: i < 3 ? 13 : 10 }))],
    ["G5", "growth over a third", "pass", withYears((y, i) => ({ ...y, eps_diluted: i < 3 ? 13.4 : 10 }))],
    ["G5", "twelve years of history", "not_evaluated", snapshot({}, {}, 12)],
    ["G6", "P/E of 15 on average EPS", "pass", { ...eps([4, 5, 6]), price: 75 }],
    ["G6", "P/E just over 15", "fail", { ...eps([4, 5, 6]), price: 75.1 }],
    ["G6", "average loss", "fail", eps([1, 1, -5])],
    ["G7", "high P/B rescued by low P/E", "pass", snapshot({ marketCap: 10e9, price: 80 })],
    ["G7", "high P/B and P/E", "fail", snapshot({ marketCap: 20e9, price: 200 })],
    ["G7", "negative equity", "fail", snapshot({}, { total_equity: -1 })],
    ["G7", "no market cap", "not_evaluated", snapshot({ marketCap: null })],
  ])("%s: %s -> %s", (id, _what, status, s) => expect(outcome(graham(s, config), id).status).toBe(status));
});

describe("profitJump", () => {
  // Newest first. Net income follows EPS on 30M shares.
  const jump = (e: (number | null)[], revenue: number[]) =>
    profitJump(withYears((y, i) => ({ ...y, eps_diluted: e[i]!, net_income: e[i] === null ? null : e[i]! * 30e6, revenue: revenue[i]! }), e.length), config);
  const flat = [1e9, 1e9, 1e9, 1e9];
  it("flags AZZ's joint venture gain", () => {
    const j = jump([10.5, 1.79, 3.46, -2.45], [1.65e9, 1.58e9, 1.54e9, 1.32e9]);
    expect(j).toMatchObject({ eps: 10.5, bestEps: 3.46 });
    expect(j!.epsTimes).toBeCloseTo(3.03);
  });
  it("flags a first profit after losses", () => expect(jump([1, -1, -2, -1], flat)).toMatchObject({ epsTimes: null }));
  it.each<[string, (number | null)[], number[]]>([
    ["fast growth at a steady margin", [4.9, 2.94, 1.19, 0.17], [2.16e9, 1.3e9, 0.6e9, 0.27e9]],
    ["ordinary growth", [7, 6.3, 4.9, 3.2], flat],
    ["a rebound to an old level", [5, 1, 1, 4.9], flat],
    ["a loss", [-1, -2, -2, -2], flat],
    ["a missing year", [10, 2, null, 2], flat],
    ["a short record", [10, 2, 2], flat],
  ])("leaves %s alone", (_, e, revenue) => expect(jump(e, revenue)).toBeNull());
});

describe("Net-net", () => {
  // Current assets 4B less total liabilities 3B: NCAV is 1B.
  it.each([[660e6, "pass"], [670e6, "fail"], [null, "not_evaluated"]])("market cap %s -> %s", (marketCap, status) => {
    expect(outcome(netNet(snapshot({ marketCap }), config), "N1").status).toBe(status);
  });
  it("fails when liabilities exceed current assets", () => {
    expect(netNet(snapshot({ marketCap: 1 }, { total_liabilities: 5e9 }), config).passed).toBe(false);
  });
});

describe("Lynch", () => {
  it("passes a stock that meets every core rule, whatever the bonuses", () => {
    const result = lynch(snapshot(), config);
    expect(result).toMatchObject({ passed: true, score: 100 });
    expect(outcome(result, "L1").metrics.peg).toBeCloseTo(8 / 15, 6);
    expect(outcome(result, "L2").metrics.growth_plus_yield_to_pe).toBeCloseTo((15 + 2.5) / 8, 6);
  });
  it.each<Case>([
    ["L1", "PEG over 1", "fail", snapshot({ price: 151 })],
    ["L1", "shrinking earnings", "fail", eps([5, 6, 7, 8, 9, 10])],
    ["L1", "losing money", "fail", eps([-1])],
    ["L1", "losses at the start of the period", "not_evaluated", eps([5, 4, 3, 2, 1, -1, -2, -3])],
    ["L1", "seven years of history", "not_evaluated", snapshot({}, {}, 7)],
    ["L2", "growth plus yield too low for the P/E", "fail", snapshot({ price: 120 })],
    ["L3", "heavy debt", "fail", snapshot({}, { lt_debt: 2.6e9 })],
    ["L3", "short-term debt counts", "fail", snapshot({}, { st_debt: 1.6e9 })],
    ["L3", "heavy debt but net cash", "pass", snapshot({}, { lt_debt: 2.6e9, cash: 2.7e9 })],
    ["L3", "negative equity", "fail", snapshot({}, { total_equity: -1, cash: 0 })],
    ["L3", "unknown debt", "not_evaluated", snapshot({}, { lt_debt: null })],
    ["L4", "inventory outgrowing sales", "fail", snapshot({}, { inventory: 600e6 })],
    ["L4", "no inventory", "not_applicable", withYears((y) => ({ ...y, inventory: null }))],
    ["L4", "inventory missing for one year", "not_evaluated", snapshot({}, { inventory: null })],
    ["L5", "no feed", "not_evaluated", snapshot()],
    ["L5", "40% institutional", "pass", snapshot({ institutionalOwnership: 0.4 })],
    ["L6", "net buying", "pass", snapshot({ netInsiderPurchases: 1 })],
    ["L7", "buybacks", "pass", snapshot({}, { shares_diluted: 99e6 })],
    ["L7", "dilution", "fail", snapshot({}, { shares_diluted: 101e6 })],
  ])("%s: %s -> %s", (id, _what, status, s) => expect(outcome(lynch(s, config), id).status).toBe(status));

  it("doesn't mistake a rebound for growth", () => {
    // Disney's EPS, fiscal 2026 back to 2019: up fivefold on 2021 alone, but below 2019.
    const disney = eps([5.63, 6.85, 2.72, 1.29, 1.72, 1.09, -1.58, 6.64]);
    expect(epsGrowth(disney, config)).toBeCloseTo((5.63 / 6.64) ** 0.2 - 1, 6);
    expect(outcome(lynch(disney, config), "L1").status).toBe("fail");
  });
  it("doesn't let one bumper year set the growth rate", () => {
    const spike = eps([10.5, 1.79, 3.46, 3, 3.35, 1.52, 1.84, 1.96]);
    expect(epsGrowth(spike, config)).toBeCloseTo((15.75 / 5.32) ** 0.2 - 1, 6);
  });
  it("never scores 100 without a full pass", () => {
    // Inventory growth is a hair above sales growth; buybacks add the bonus.
    const s = snapshot({}, { inventory: 501e6, shares_diluted: 99e6 });
    expect(lynch(s, config)).toMatchObject({ passed: false, score: 99.9 });
  });
  it("still passes in full when a test doesn't apply", () => {
    expect(lynch(withYears((y) => ({ ...y, inventory: null })), config).passed).toBe(true);
  });
  it("adds bonus points without letting them rescue a failure", () => {
    const heavyDebt = { lt_debt: 5e9 };
    const plain = lynch(snapshot({}, heavyDebt), config);
    const bonus = lynch(snapshot({}, { ...heavyDebt, shares_diluted: 99e6 }), config);
    expect(plain.score).toBe(75);
    expect(bonus).toMatchObject({ score: 80, passed: false });
  });

  it.each([
    ["fast grower", eps([25, 20, 16, 13, 11, 10])],
    ["stalwart", snapshot()],
    ["slow grower", eps([11, 10.8, 10.6, 10.4, 10.2, 10])],
    ["cyclical", eps([10, 5, 12, 6, 11, 9])],
    ["turnaround", eps([1, -2, 3])],
    ["asset play", snapshot({ marketCap: 4e9 })],
    ["unknown", snapshot({}, { eps_diluted: null })],
  ])("tags a %s", (category, s) => expect(categorize(s, config)).toBe(category));
});

describe("Buffett", () => {
  it("passes a stock that meets every rule", () => {
    expect(buffett(snapshot(), config)).toMatchObject({ passed: true, score: 100 });
  });
  const roeYears = (good: number, count = 14) => withYears((y, i) => ({ ...y, net_income: y.total_equity! * (i < good ? 0.15 : 0.1) }), count);
  it.each<Case>([
    ["B1", "eight good years of ten", "pass", roeYears(8)],
    ["B1", "seven good years of ten", "fail", roeYears(7)],
    ["B1", "seven good years on record", "not_evaluated", snapshot({}, {}, 7)],
    ["B1", "negative equity", "fail", withYears((y) => ({ ...y, total_equity: -1 }))],
    ["B2", "high debt but quickly repaid", "pass", snapshot({}, { lt_debt: 3.9e9 })],
    ["B2", "high debt on both measures", "fail", snapshot({}, { lt_debt: 4.1e9 })],
    ["B3", "thin margin", "fail", withYears((y) => ({ ...y, gross_profit: y.revenue! * 0.39 }))],
    ["B3", "erratic margin", "fail", withYears((y, i) => ({ ...y, gross_profit: y.revenue! * (i % 2 ? 0.42 : 0.56) }))],
    ["B3", "no cost of revenue", "not_evaluated", snapshot({}, { gross_profit: null })],
    ["B4", "shrinking owner earnings", "fail", withYears((y, i) => ({ ...y, cfo: 1e9 + i * 1e8 }))],
    ["B4", "one negative year", "fail", withYears((y, i) => (i === 5 ? { ...y, cfo: 0 } : y))],
    ["B4", "a gap in capex", "not_evaluated", withYears((y, i) => (i === 5 ? { ...y, capex: null } : y))],
    ["B5", "value created under $1 per $1 kept", "fail", snapshot({ marketCap: 5e9 })],
    ["B5", "no price ten years ago", "not_evaluated", snapshot({ marketCaps: [] })],
    ["B5", "a loss-maker that shrank by less than it lost", "fail",
      { ...withYears((y) => ({ ...y, net_income: -1e9 })), marketCap: 1e9, marketCaps: Array(14).fill(2e9) }],
    ["B6", "overpriced", "fail", snapshot({ marketCap: 40e9 })],
    ["B6", "burning cash", "fail", withYears((y) => ({ ...y, cfo: 0 }))],
  ])("%s: %s -> %s", (id, _what, status, s) => expect(outcome(buffett(s, config), id).status).toBe(status));

  it("values flat owner earnings by hand-checkable arithmetic", () => {
    // 100 a year for 10 years at 10% = 614.457; terminal 100 * 1.025 / 0.075 = 1366.667, discounted = 526.909
    expect(intrinsicValue(100, 0, config.buffett)).toBeCloseTo(1141.366, 2);
  });
  it("caps the growth rate", () => {
    expect(outcome(buffett(snapshot(), config), "B6").metrics.growth_used).toBe(0.1);
  });
});

describe("scoring and funnel", () => {
  it("gives a near miss partial credit", () => {
    // 10% short of the threshold, with credit running out at 50%.
    expect(outcome(graham(snapshot({}, { revenue: 1.8e9 }), config), "G1").credit).toBeCloseTo(0.8, 6);
  });
  it("lets missing data lower the score and block a pass", () => {
    expect(graham(snapshot({}, { revenue: null }), config)).toMatchObject({ passed: false, score: 85.7 });
  });

  const result = (screen: any, passed: boolean, score: number) => ({ screen, passed, score, tests: [] });
  it("keeps passes and near misses, best first, and ignores net-nets", () => {
    const stocks = [
      { ticker: "LOW", results: [result("graham", false, 84.9)] },
      { ticker: "NEAR", results: [result("graham", false, 85)] },
      { ticker: "PASS", results: [result("graham", false, 20), result("lynch", true, 100)] },
      { ticker: "NET", results: [result("netnet", true, 100), result("graham", false, 10)] },
    ];
    expect(funnel(stocks, config).map((s) => s.ticker)).toEqual(["PASS", "NEAR"]);
  });
  it("caps the list", () => {
    const stocks = Array.from({ length: 50 }, (_, i) => ({ ticker: `T${i}`, results: [result("lynch", true, 100)] }));
    expect(funnel(stocks, config)).toHaveLength(30);
  });

  it.each([
    [null, snapshot(), "2026-03-02"],
    ["price is from 2026-03-01", snapshot(), "2026-04-01"],
    ["last annual report covers 2025-12-31", snapshot({ priceDate: "2027-09-01" }), "2027-09-01"],
    ["below minimum market cap", snapshot({ marketCap: 299e6 }), "2026-03-02"],
    ["no share count", snapshot({ marketCap: null }), "2026-03-02"],
  ])("eligibility: %s", (reason, s, asOf) => expect(ineligible(s, config, asOf)).toBe(reason));

  it("ignores years beyond what a screen needs", () => {
    const s = snapshot();
    expect(graham({ ...s, years: [...s.years, goodYear(14, { eps_diluted: -5 })] }, config).passed).toBe(true);
  });
});
