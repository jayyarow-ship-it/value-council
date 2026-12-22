/**
 * Real filings and prices as of 2026-12-18. The expected numbers were worked out
 * separately from the raw SEC data, not copied from the screens' output.
 */
import { describe, expect, it } from "vitest";
import { screenConfig as config } from "../config/screens.ts";
import { parseCompanyFacts } from "../src/edgar/parse.ts";
import { buffett } from "../src/screens/buffett.ts";
import { graham, netNet } from "../src/screens/graham.ts";
import { lynch } from "../src/screens/lynch.ts";
import { ineligible } from "../src/screens/run.ts";
import { skipReason } from "../src/universe/skip.ts";
import { fixture, fixtureSnapshot, outcome, statuses } from "./helpers.ts";

describe("Coca-Cola", () => {
  const s = fixtureSnapshot("KO");
  it("reads the 2025 annual report", () => {
    expect(s.years[0]).toMatchObject({
      fiscal_year: 2025, revenue: 47_941e6, net_income: 13_107e6, eps_diluted: 3.04, dividends_per_share: 2.04,
      lt_debt: 42_119e6, // under a tag KO only started using in 2023
      total_liabilities: 70_541e6, // not tagged, so derived from assets less all equity
    });
  });
  it("passes on quality and fails on price and liquidity", () => {
    const g = graham(s, config);
    expect(statuses(g)).toEqual({ G1: "pass", G2: "fail", G3: "pass", G4: "pass", G5: "pass", G6: "fail", G7: "fail" });
    expect(outcome(g, "G5").metrics.growth_ratio).toBeCloseTo(1.5416, 4);
    expect(outcome(g, "G6").metrics.pe_3yr).toBeCloseTo(35.149, 3);
    expect(outcome(lynch(s, config), "L1").metrics.peg).toBeCloseTo(2.749, 3);
    const b = buffett(s, config);
    expect(statuses(b)).toEqual({ B1: "pass", B2: "pass", B3: "pass", B4: "pass", B5: "pass", B6: "fail" });
    expect(outcome(b, "B1").metrics.good_years).toBe(9); // 2017's tax charge is the exception
    expect(outcome(b, "B6").metrics.intrinsic_value! / 1e6).toBeCloseTo(83_477, 0);
  });
});

describe("Apple", () => {
  const s = fixtureSnapshot("AAPL");
  it("puts EPS from before both splits on today's basis", () => {
    const raw = parseCompanyFacts(fixture("AAPL").doc).find((y) => y.period_end === "2012-09-29")!;
    expect(raw).toMatchObject({ eps_diluted: 6.31, per_share_filed: { eps_diluted: "2014-10-27" } }); // $44.15 before the 7:1 split
    expect(s.years.find((y) => y.period_end === "2012-09-29")!.eps_diluted).toBeCloseTo(44.15 / 28, 2);
    expect(outcome(graham(s, config), "G5").metrics.growth_ratio).toBeCloseTo(3.7565, 4);
  });
  it("follows revenue across tag changes", () => {
    expect(s.years.every((y) => y.revenue! > 0)).toBe(true);
    expect(s.years.find((y) => y.fiscal_year === 2025)!.revenue).toBe(416_161e6);
  });
  it("values the company ten years ago on the same share basis", () => {
    // $106.10 on 2016-08-31 x 5.5bn diluted shares
    expect(s.marketCaps[10]! / 1e9).toBeCloseTo(583.6, 0);
    expect(outcome(buffett(s, config), "B5").status).toBe("pass");
  });
  it("is a fine business at a price none of them would pay", () => {
    expect([graham, lynch, buffett].map((run) => run(s, config).passed)).toEqual([false, false, false]);
    expect(outcome(buffett(s, config), "B6").metrics.intrinsic_value! / 1e6).toBeCloseTo(2_710_859, 0);
  });
});

describe("Nucor", () => {
  it("is tagged cyclical", () => {
    const s = fixtureSnapshot("NUE");
    expect(lynch(s, config).tags).toEqual({ category: "cyclical" });
    expect(outcome(graham(s, config), "G5").metrics.growth_ratio).toBeCloseTo(8.7577, 4);
    expect(outcome(buffett(s, config), "B1").metrics.good_years).toBe(5);
  });
});

describe("Emerson Radio", () => {
  const s = fixtureSnapshot("MSN");
  it("is a net-net", () => {
    // 21.04m shares x $0.2458 = $5.2m, against $18.127m current assets less $1.442m liabilities
    const n = outcome(netNet(s, config), "N1");
    expect(n).toMatchObject({ status: "pass", metrics: { ncav: 16_685_000 } });
    expect(n.metrics.price_to_ncav).toBeCloseTo((21_042_652 * 0.2458) / 16_685_000, 4);
  });
  it("is far too small for the main universe", () => {
    expect(ineligible(s, config, "2026-12-18")).toBe("below minimum market cap");
  });
  it("isn't fooled by a cover page that lists only 3.3m shares", () => {
    const year = s.years.findIndex((y) => y.shares_out === 3_305_640);
    expect(year).toBeGreaterThan(0);
    const close = s.marketCaps[year]! / 21_042_652;
    expect(close).toBeGreaterThan(0.3);
    expect(close).toBeLessThan(1);
  });
});

describe("skipped industries", () => {
  it.each([
    ["JPMorgan", 6021, "Diversified Banks", "bank or financial"],
    ["Travelers", 6331, "Property & Casualty Insurance", "insurer"],
    ["Realty Income", 6798, "Retail REITs", "reit"],
    ["a SPAC", 6770, null, "spac"],
    ["a bank with no SIC code", null, "Regional Banks", "bank or financial"],
    ["Visa", 7389, "Transaction & Payment Processing Services", null],
    ["Coca-Cola", 2080, "Soft Drinks & Non-alcoholic Beverages", null],
  ])("%s", (_name, sic, industry, reason) => expect(skipReason(sic, industry)).toBe(reason));
});
