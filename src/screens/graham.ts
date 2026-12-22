import type { ScreenConfig } from "../../config/screens.ts";
import type { Snapshot } from "./snapshot.ts";
import {
  creditAtLeast, creditAtMost, dividendPerShare, fail, mean, missing, series, summarize, test, verdict,
  type Outcome, type ScreenResult,
} from "./result.ts";

/** Defensive Investor, The Intelligent Investor ch. 14. */
export function graham(s: Snapshot, config: ScreenConfig): ScreenResult {
  const c = config.graham;
  const range = config.scoring.partialCreditRange;
  const y = s.years[0];

  const size = (): Outcome => {
    if (y?.revenue == null) return missing("no revenue");
    return verdict(y.revenue >= c.minRevenue, creditAtLeast(y.revenue, c.minRevenue, range), { revenue: y.revenue });
  };

  const finances = (): Outcome => {
    if (y?.current_assets == null || !y.current_liabilities) return missing("no current assets or liabilities");
    if (y.lt_debt === null) return missing("long-term debt not found");
    const ratio = y.current_assets / y.current_liabilities;
    const netCurrentAssets = y.current_assets - y.current_liabilities;
    const debtOk = y.lt_debt <= netCurrentAssets;
    const debtCredit = debtOk ? 1 : netCurrentAssets > 0 ? creditAtMost(y.lt_debt, netCurrentAssets, range) : 0;
    return verdict(
      ratio >= c.minCurrentRatio && debtOk,
      Math.min(creditAtLeast(ratio, c.minCurrentRatio, range), debtCredit),
      { current_ratio: ratio, lt_debt: y.lt_debt, net_current_assets: netCurrentAssets },
    );
  };

  const stability = (): Outcome => {
    const eps = s.years.slice(0, c.earningsYears).map((r) => r.eps_diluted);
    const positive = eps.filter((e) => e !== null && e > 0).length;
    const metrics = { positive_years: positive, years_checked: eps.length };
    if (eps.some((e) => e !== null && e <= 0)) return fail(creditAtLeast(positive, c.earningsYears, range), metrics);
    if (positive < c.earningsYears) return missing(`only ${positive} years of EPS`, metrics);
    return verdict(true, 1, metrics);
  };

  const dividends = (): Outcome => {
    // Declared per share comes first: cash paid can trail on for years after a cut.
    const paid = s.years.slice(0, c.dividendYears).map(dividendPerShare);
    const years = paid.filter((d) => d !== null && d > 0).length;
    const metrics = { years_paid: years, years_checked: paid.length };
    if (paid.some((d) => d !== null && d <= 0)) return fail(creditAtLeast(years, c.dividendYears, range), metrics);
    if (years < c.dividendYears) return missing(`only ${years} years of dividend data`, metrics);
    return verdict(true, 1, metrics);
  };

  const recentEps = series(s.years, "eps_diluted", 3);
  const avgEps = recentEps && mean(recentEps);

  const growth = (): Outcome => {
    const old = series(s.years, "eps_diluted", 3, c.growthLookbackYears);
    if (avgEps === null || !old) return missing(`needs ${c.growthLookbackYears + 3} years of EPS`);
    const metrics = { avg_eps_now: avgEps, avg_eps_then: mean(old) };
    if (avgEps <= 0) return fail(0, metrics);
    if (mean(old) <= 0) return missing("growth is undefined from a loss", metrics);
    const ratio = avgEps / mean(old);
    return verdict(ratio >= c.minEpsGrowthRatio, creditAtLeast(ratio, c.minEpsGrowthRatio, range), { ...metrics, growth_ratio: ratio });
  };

  const pe = avgEps !== null && avgEps > 0 ? s.price / avgEps : null;
  const earningsMultiple = (): Outcome => {
    if (avgEps === null) return missing("needs 3 years of EPS");
    if (pe === null) return fail(0, { avg_eps: avgEps }, "average EPS is negative");
    return verdict(pe <= c.maxPe, creditAtMost(pe, c.maxPe, range), { pe_3yr: pe });
  };

  const assetMultiple = (): Outcome => {
    if (y?.total_equity == null || s.marketCap === null) return missing("no equity or market cap");
    if (y.total_equity <= 0) return fail(0, { equity: y.total_equity }, "negative equity");
    const pb = s.marketCap / y.total_equity;
    const product = pe === null ? null : pe * pb;
    const ok = pb <= c.maxPb || (product !== null && product <= c.maxPeTimesPb);
    const credit = Math.max(
      creditAtMost(pb, c.maxPb, range),
      product === null ? 0 : creditAtMost(product, c.maxPeTimesPb, range),
    );
    return verdict(ok, credit, { pb, pe_times_pb: product });
  };

  const latestDividend = y ? dividendPerShare(y) : null;
  const result = summarize("graham", [
    test("G1", "Adequate size", size()),
    test("G2", "Strong finances", finances()),
    test("G3", "Earnings stability", stability()),
    test("G4", "Dividend record", dividends()),
    test("G5", "Earnings growth", growth()),
    test("G6", "Moderate P/E", earningsMultiple()),
    test("G7", "Moderate P/B", assetMultiple()),
  ], config);
  if (latestDividend) result.tests[3]!.metrics.dividend_yield = latestDividend / s.price;
  return result;
}

/** Price below two-thirds of net current asset value. Uses the last annual balance sheet. */
export function netNet(s: Snapshot, config: ScreenConfig): ScreenResult {
  const y = s.years[0];
  const run = (): Outcome => {
    if (y?.current_assets == null || y.total_liabilities === null || s.marketCap === null) {
      return missing("no current assets, liabilities or market cap");
    }
    const ncav = y.current_assets - y.total_liabilities;
    if (ncav <= 0) return fail(0, { ncav });
    const ratio = s.marketCap / ncav;
    const max = config.netnet.maxPriceToNcav;
    return verdict(ratio < max, creditAtMost(ratio, max, config.scoring.partialCreditRange), { ncav, price_to_ncav: ratio });
  };
  return summarize("netnet", [test("N1", "Price below 2/3 of NCAV", run())], config);
}
