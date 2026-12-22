import type { ScreenConfig } from "../../config/screens.ts";
import type { Snapshot } from "./snapshot.ts";
import {
  creditAtLeast, creditAtMost, dividendPerShare, fail, missing, notApplicable, summarize, test, totalDebt, verdict,
  type Outcome, type ScreenResult,
} from "./result.ts";

export type LynchCategory = "slow grower" | "stalwart" | "fast grower" | "cyclical" | "turnaround" | "asset play" | "unknown";

/** Compound annual growth, or null when either end is missing or not positive. */
export function epsGrowth(s: Snapshot, years: number): number | null {
  const now = s.years[0]?.eps_diluted;
  const then = s.years[years]?.eps_diluted;
  return now && then && now > 0 && then > 0 ? (now / then) ** (1 / years) - 1 : null;
}

/** A rough first guess for the Lynch analyst to check. */
export function categorize(s: Snapshot, config: ScreenConfig): LynchCategory {
  const c = config.lynch.category;
  const eps = s.years.slice(0, 11).map((y) => y.eps_diluted);
  const now = eps[0];
  if (now == null) return "unknown";
  if (now <= 0 || eps.slice(1, 1 + c.turnaroundYears).some((e) => e !== null && e !== undefined && e <= 0)) return "turnaround";
  const equity = s.years[0]!.total_equity;
  if (s.marketCap !== null && equity !== null && equity > 0 && s.marketCap / equity < c.assetPlayPb) return "asset play";
  const drops = eps.slice(1).filter((prev, i) => {
    const next = eps[i];
    return prev != null && next != null && prev > 0 && next < prev * (1 - c.cyclicalDrop);
  }).length;
  if (drops >= c.cyclicalDrops) return "cyclical";
  const growth = epsGrowth(s, config.lynch.growthYears);
  if (growth === null) return "unknown";
  return growth >= c.fastGrowth ? "fast grower" : growth >= c.stalwartGrowth ? "stalwart" : "slow grower";
}

/** One Up on Wall Street. */
export function lynch(s: Snapshot, config: ScreenConfig): ScreenResult {
  const c = config.lynch;
  const range = config.scoring.partialCreditRange;
  const [y, prior] = s.years;
  const eps = y?.eps_diluted ?? null;
  const pe = eps !== null && eps > 0 ? s.price / eps : null;
  const growth = epsGrowth(s, c.growthYears);

  /** Shared preconditions for the two growth tests. */
  const growthProblem = (): Outcome | null => {
    if (eps === null) return missing("no EPS");
    if (pe === null) return fail(0, { eps }, "losing money");
    if (growth === null) return missing(`no positive EPS ${c.growthYears} years ago`, { pe });
    return null;
  };

  const peg = (): Outcome => {
    const problem = growthProblem();
    if (problem) return problem;
    const growthPct = growth! * 100;
    if (growthPct <= 0) return fail(0, { pe, eps_growth_pct: growthPct }, "earnings are shrinking");
    const value = pe! / growthPct;
    return verdict(value <= c.maxPeg, creditAtMost(value, c.maxPeg, range), { pe, eps_growth_pct: growthPct, peg: value });
  };

  const dividendAdjusted = (): Outcome => {
    const problem = growthProblem();
    if (problem) return problem;
    const dividend = dividendPerShare(y!);
    if (dividend === null) return missing("no dividend data");
    const yieldPct = (dividend / s.price) * 100;
    const value = (growth! * 100 + yieldPct) / pe!;
    return verdict(value >= c.minDividendAdjusted, creditAtLeast(value, c.minDividendAdjusted, range), {
      dividend_yield_pct: yieldPct, growth_plus_yield_to_pe: value,
    });
  };

  const balanceSheet = (): Outcome => {
    const debt = y ? totalDebt(y) : null;
    if (debt === null) return missing("debt not found");
    const metrics = { debt, cash: y!.cash };
    if (y!.cash !== null && y!.cash >= debt) return verdict(true, 1, metrics, "net cash");
    if (y!.total_equity === null) return missing("no equity", metrics);
    if (y!.total_equity <= 0) return fail(0, metrics, "negative equity");
    const ratio = debt / y!.total_equity;
    return verdict(ratio <= c.maxDebtToEquity, creditAtMost(ratio, c.maxDebtToEquity, range), { ...metrics, debt_to_equity: ratio });
  };

  const inventory = (): Outcome => {
    if (!y?.inventory && !prior?.inventory) return notApplicable("no inventory");
    if (!y?.inventory || !prior?.inventory || !y.revenue || !prior.revenue) return missing("needs two years of inventory and sales");
    const inventoryGrowth = y.inventory / prior.inventory - 1;
    const salesGrowth = y.revenue / prior.revenue - 1;
    // The gap is in percentage points, so compare the growth multiples.
    return verdict(inventoryGrowth <= salesGrowth, creditAtMost(1 + inventoryGrowth, 1 + salesGrowth, range), {
      inventory_growth: inventoryGrowth, sales_growth: salesGrowth,
    });
  };

  const underOwned = (): Outcome =>
    s.institutionalOwnership === null
      ? missing("no ownership feed yet")
      : verdict(s.institutionalOwnership < c.maxInstitutionalOwnership, 0, { institutional_ownership: s.institutionalOwnership });

  const insiders = (): Outcome =>
    s.netInsiderPurchases === null
      ? missing("no insider feed yet")
      : verdict(s.netInsiderPurchases > 0, 0, { net_insider_purchases: s.netInsiderPurchases });

  const buybacks = (): Outcome => {
    const now = y?.shares_diluted;
    const then = s.years[c.shareCountYears]?.shares_diluted;
    if (!now || !then) return missing(`needs share counts ${c.shareCountYears} years apart`);
    return verdict(now < then, 0, { share_change: now / then - 1 });
  };

  return summarize("lynch", [
    test("L1", "Growth at a fair price (PEG)", peg()),
    test("L2", "Dividend-adjusted growth", dividendAdjusted()),
    test("L3", "Healthy balance sheet", balanceSheet()),
    test("L4", "Inventory discipline", inventory()),
    test("L5", "Under-owned", underOwned(), true),
    test("L6", "Insiders buying", insiders(), true),
    test("L7", "Shrinking share count", buybacks(), true),
  ], config, { category: categorize(s, config) });
}
