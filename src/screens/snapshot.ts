import { daysBetween } from "../lib/dates.ts";
import { PER_SHARE, SHARE_COUNTS, type Close, type FundamentalYear, type Split } from "../types.ts";

/** Everything a screen needs, on one consistent share basis. */
export interface Snapshot {
  ticker: string;
  price: number;
  priceDate: string;
  marketCap: number | null;
  /** Newest first, consecutive, split-adjusted to priceDate. */
  years: FundamentalYear[];
  /** Split-adjusted market cap at each year's end, matching `years`. */
  marketCaps: (number | null)[];
  /** Fraction held by institutions, and net insider purchases. No feed yet, so always null in Phase 1. */
  institutionalOwnership: number | null;
  netInsiderPurchases: number | null;
}

export interface SnapshotInput {
  ticker: string;
  years: FundamentalYear[];
  closes: Close[];
  splits: Split[];
  latestShares?: { shares: number; filed: string } | null;
}

/**
 * A figure filed before a split is on the old basis; one filed after it has
 * already been restated. So only splits after the filing date apply.
 */
export function splitFactorSince(splits: Split[], date: string, until: string): number {
  return splits.reduce((f, s) => (s.date > date && s.date <= until ? f * s.factor : f), 1);
}

export function adjustForSplits(year: FundamentalYear, splits: Split[], until: string): FundamentalYear {
  const adjusted = { ...year };
  const factor = (metric: (typeof PER_SHARE)[number] | (typeof SHARE_COUNTS)[number]) =>
    splitFactorSince(splits, year.per_share_filed[metric] ?? year.filed, until);
  for (const m of PER_SHARE) if (year[m] !== null) adjusted[m] = year[m]! / factor(m);
  for (const m of SHARE_COUNTS) if (year[m] !== null) adjusted[m] = year[m]! * factor(m);
  return adjusted;
}

/**
 * Share counts are sometimes missing a class or filed in thousands. Earnings
 * divided by EPS settles which one to believe.
 */
export function pickShares(candidates: (number | null | undefined)[], year: FundamentalYear | undefined): number | null {
  const valid = candidates.filter((c): c is number => c != null && c > 0);
  const implied = year?.net_income && year.eps_diluted ? year.net_income / year.eps_diluted : null;
  // Tiny EPS is too coarsely rounded to imply a share count.
  if (implied === null || implied <= 0 || Math.abs(year!.eps_diluted!) < 0.05) return valid[0] ?? null;
  return valid.find((c) => c / implied > 0.5 && c / implied < 2) ?? implied;
}

export function buildSnapshot(input: SnapshotInput): Snapshot | null {
  const closes = [...input.closes].sort((a, b) => a.date.localeCompare(b.date));
  const last = closes.at(-1);
  if (!last || !input.years.length) return null;

  const sorted = [...input.years].sort((a, b) => b.period_end.localeCompare(a.period_end));
  const years: FundamentalYear[] = [];
  for (const year of sorted) {
    const newer = years.at(-1);
    if (newer && daysBetween(year.period_end, newer.period_end) > 500) break; // a missing year ends the usable history
    years.push(adjustForSplits(year, input.splits, last.date));
  }

  const latest = input.latestShares;
  const latestShares = latest ? latest.shares * splitFactorSince(input.splits, latest.filed, last.date) : null;
  const shares = pickShares([latestShares, years[0]?.shares_out, years[0]?.shares_diluted], years[0]);

  const marketCaps = years.map((year) => {
    const close = closes.findLast((c) => c.date <= year.period_end);
    if (!close || daysBetween(close.date, year.period_end) > 40) return null;
    const yearShares = pickShares([year.shares_diluted, year.shares_out], year);
    return yearShares === null ? null : (close.close / splitFactorSince(input.splits, close.date, last.date)) * yearShares;
  });

  return {
    ticker: input.ticker,
    price: last.close,
    priceDate: last.date,
    marketCap: shares === null ? null : shares * last.close,
    years,
    marketCaps,
    institutionalOwnership: null,
    netInsiderPurchases: null,
  };
}
