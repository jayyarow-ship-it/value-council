import type { ScreenConfig } from "../../config/screens.ts";
import type { FundamentalYear } from "../types.ts";
import type { Snapshot } from "./snapshot.ts";
import {
  creditAtLeast, creditAtMost, dividendsPaid, fail, mean, missing, stdDev, summarize, test, totalDebt, verdict,
  type Outcome, type ScreenResult,
} from "./result.ts";

export const ownerEarnings = (y: FundamentalYear) => (y.cfo === null || y.capex === null ? null : y.cfo - y.capex);

/** Present value of `years` of growing owner earnings plus a perpetuity. */
export function intrinsicValue(base: number, growth: number, c: ScreenConfig["buffett"]): number {
  let cash = base;
  let value = 0;
  for (let t = 1; t <= c.dcfYears; t++) {
    cash *= 1 + growth;
    value += cash / (1 + c.discountRate) ** t;
  }
  const terminal = (cash * (1 + c.terminalGrowth)) / (c.discountRate - c.terminalGrowth);
  return value + terminal / (1 + c.discountRate) ** c.dcfYears;
}

/** Shareholder letters. Moat and management are left to the analyst. */
export function buffett(s: Snapshot, config: ScreenConfig): ScreenResult {
  const c = config.buffett;
  const range = config.scoring.partialCreditRange;
  const y = s.years[0];
  const decade = s.years.slice(0, c.years);

  const returns = (): Outcome => {
    const known = decade.filter((r) => r.net_income !== null && r.total_equity !== null);
    // Negative equity makes ROE meaningless, so those years don't count as good ones.
    const good = known.filter((r) => r.total_equity! > 0 && r.net_income! / r.total_equity! >= c.minRoe).length;
    const metrics = { good_years: good, years_checked: known.length };
    if (good >= c.minRoeYears) return verdict(true, 1, metrics);
    if (good + (c.years - known.length) >= c.minRoeYears) return missing(`only ${known.length} years of ROE`, metrics);
    return fail(creditAtLeast(good, c.minRoeYears, range), metrics);
  };

  const leverage = (): Outcome => {
    const debt = y ? totalDebt(y) : null;
    if (debt === null) return missing("debt not found");
    const { total_equity: equity, net_income: income, lt_debt: ltDebt } = y!;
    if (equity === null && income === null) return missing("no equity or net income");
    const toEquity = equity !== null && equity > 0 ? debt / equity : null;
    const toIncome = income !== null && income > 0 ? ltDebt! / income : null;
    const ok = (toEquity !== null && toEquity <= c.maxDebtToEquity) || (toIncome !== null && toIncome <= c.maxDebtToNetIncome);
    const credit = Math.max(
      toEquity === null ? 0 : creditAtMost(toEquity, c.maxDebtToEquity, range),
      toIncome === null ? 0 : creditAtMost(toIncome, c.maxDebtToNetIncome, range),
    );
    return verdict(ok, credit, { debt_to_equity: toEquity, lt_debt_to_net_income: toIncome });
  };

  const pricingPower = (): Outcome => {
    const margins = decade.filter((r) => r.gross_profit !== null && r.revenue).map((r) => r.gross_profit! / r.revenue!);
    if (y?.gross_profit == null || !y.revenue) return missing("no gross margin for the latest year");
    const metrics = { gross_margin: margins[0]!, gross_margin_std_dev: stdDev(margins), years_checked: margins.length };
    const high = metrics.gross_margin >= c.minGrossMargin;
    if (high && margins.length < c.minGrossMarginYears) return missing(`only ${margins.length} years of gross margin`, metrics);
    return verdict(
      high && metrics.gross_margin_std_dev < c.maxGrossMarginStdDev,
      Math.min(
        creditAtLeast(metrics.gross_margin, c.minGrossMargin, range),
        creditAtMost(metrics.gross_margin_std_dev, c.maxGrossMarginStdDev, range),
      ),
      metrics,
    );
  };

  // Three-year averages at each end, so one odd year doesn't set the trend.
  const earnings = decade.map(ownerEarnings);
  const full = earnings.length === c.years && earnings.every((e) => e !== null) ? (earnings as number[]) : null;
  const recent = earnings.length >= 3 && earnings.slice(0, 3).every((e) => e !== null) ? mean(earnings.slice(0, 3) as number[]) : null;
  const early = full && mean(full.slice(-3));
  const growth = recent !== null && early !== null && recent > 0 && early > 0 ? (recent / early) ** (1 / (c.years - 3)) - 1 : null;

  const ownerEarningsTest = (): Outcome => {
    if (recent !== null && recent <= 0) return fail(0, { owner_earnings_3yr: recent });
    if (!full || recent === null || early === null) return missing(`needs ${c.years} years of cash flow`, { owner_earnings_3yr: recent });
    const positive = full.filter((e) => e > 0).length;
    return verdict(
      positive === c.years && recent > early,
      Math.min(positive / c.years, early > 0 ? creditAtLeast(recent, early, range) : 1),
      { owner_earnings_3yr: recent, owner_earnings_start: early, positive_years: positive, growth },
    );
  };

  const retained = (): Outcome => {
    const then = s.marketCaps[c.years] ?? null;
    if (s.marketCap === null || then === null || decade.length < c.years) return missing(`no market cap ${c.years} years ago`);
    const kept = decade.map((r) => {
      const dividends = dividendsPaid(r);
      return r.net_income === null || dividends === null ? null : r.net_income - dividends;
    });
    if (kept.some((k) => k === null)) return missing("needs income and dividends for every year");
    const total = (kept as number[]).reduce((a, b) => a + b, 0);
    const gain = s.marketCap - then;
    // A company that retained nothing, or lost money, still has to be worth no less than before.
    return verdict(gain >= Math.max(total, 0), total > 0 ? creditAtLeast(gain, total, range) : 0, {
      market_cap_gain: gain, retained_earnings: total, value_per_dollar_retained: total > 0 ? gain / total : null,
    });
  };

  const marginOfSafety = (): Outcome => {
    if (recent === null || s.marketCap === null) return missing("needs 3 years of cash flow and a market cap");
    if (recent <= 0) return fail(0, { owner_earnings_3yr: recent }, "owner earnings are negative");
    if (early === null) return missing(`needs ${c.years} years of cash flow`);
    // Growth from a loss can't be measured, so assume none.
    const rate = Math.max(c.minGrowth, Math.min(c.maxGrowth, growth ?? 0));
    const value = intrinsicValue(recent, rate, c);
    const ratio = s.marketCap / value;
    return verdict(ratio <= c.maxPriceToIntrinsic, creditAtMost(ratio, c.maxPriceToIntrinsic, range), {
      intrinsic_value: value, growth_used: rate, price_to_intrinsic: ratio,
    });
  };

  return summarize("buffett", [
    test("B1", "Consistent high returns", returns()),
    test("B2", "Not juiced by leverage", leverage()),
    test("B3", "Pricing power", pricingPower()),
    test("B4", "Owner earnings", ownerEarningsTest()),
    test("B5", "Retained-earnings test", retained()),
    test("B6", "Margin of safety", marginOfSafety()),
  ], config);
}
