import { readFileSync } from "node:fs";
import { latestSharesOutstanding, parseCompanyFacts, type CompanyFacts } from "../src/edgar/parse.ts";
import type { ScreenResult } from "../src/screens/result.ts";
import { buildSnapshot, type Snapshot } from "../src/screens/snapshot.ts";
import type { Close, FundamentalYear, Split } from "../src/types.ts";

export interface Fixture { ticker: string; asOf: string; closes: Close[]; splits: Split[]; doc: CompanyFacts }
export const fixture = (ticker: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/${ticker}.json`, import.meta.url), "utf8"));

export function fixtureSnapshot(ticker: string): Snapshot {
  const f = fixture(ticker);
  return buildSnapshot({ ...f, years: parseCompanyFacts(f.doc), latestShares: latestSharesOutstanding(f.doc) })!;
}

export const outcome = (r: ScreenResult, id: string) => r.tests.find((t) => t.id === id)!;
export const statuses = (r: ScreenResult) => Object.fromEntries(r.tests.map((t) => [t.id, t.status]));

/** Year `i` years ago for a made-up company that passes every core test. */
export function goodYear(i: number, over: Partial<FundamentalYear> = {}): FundamentalYear {
  const growth = 1.15 ** -i;
  return {
    period_end: `${2025 - i}-12-31`, fiscal_year: 2025 - i, filed: `${2026 - i}-02-15`,
    revenue: 5e9 * growth, gross_profit: 2.5e9 * growth, net_income: 1e9 * growth, eps_diluted: 10 * growth,
    dividends_per_share: 2 * growth, dividends_paid: 200e6 * growth,
    total_equity: 5e9 * growth, total_assets: 8e9 * growth, total_liabilities: 3e9 * growth,
    current_assets: 4e9 * growth, current_liabilities: 1.5e9 * growth, cash: 1e9 * growth, inventory: 500e6 * growth,
    lt_debt: 1e9 * growth, st_debt: 0, cfo: 1.3e9 * growth, capex: 300e6 * growth,
    shares_diluted: 100e6, shares_out: 100e6, per_share_filed: {}, notes: [],
    ...over,
  };
}

/** Price 80 on EPS of 10: a P/E of 8 with 15% growth. */
export function snapshot(over: Partial<Snapshot> = {}, latest: Partial<FundamentalYear> = {}, count = 14): Snapshot {
  const years = Array.from({ length: count }, (_, i) => goodYear(i, i === 0 ? latest : {}));
  return {
    ticker: "TEST", price: 80, priceDate: "2026-03-01", marketCap: 8e9, years,
    marketCaps: years.map((_, i) => 8e9 * 1.15 ** -i),
    institutionalOwnership: null, netInsiderPurchases: null, ...over,
  };
}
