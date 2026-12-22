import type { ScreenConfig } from "../../config/screens.ts";
import { daysBetween } from "../lib/dates.ts";
import { buffett } from "./buffett.ts";
import { graham, netNet } from "./graham.ts";
import { lynch } from "./lynch.ts";
import type { ScreenName, ScreenResult } from "./result.ts";
import type { Snapshot } from "./snapshot.ts";

export const SCREENS: Record<ScreenName, (s: Snapshot, c: ScreenConfig) => ScreenResult> = { graham, netnet: netNet, lynch, buffett };

/** Reasons not to screen a stock at all, checked before any screen runs. */
export function ineligible(s: Snapshot, config: ScreenConfig, asOf: string): string | null {
  const u = config.universe;
  if (daysBetween(s.priceDate, asOf) > u.maxPriceAgeDays) return `price is from ${s.priceDate}`;
  if (daysBetween(s.years[0]!.period_end, asOf) > u.maxFundamentalsAgeDays) return `last annual report covers ${s.years[0]!.period_end}`;
  if (s.marketCap === null) return "no share count";
  if (s.marketCap < u.minMarketCap) return "below minimum market cap";
  return null;
}

export interface Screened { ticker: string; results: ScreenResult[] }

/** Net-nets are listed separately and don't qualify a stock for the funnel. */
export function funnel(stocks: Screened[], config: ScreenConfig): (Screened & { best: ScreenResult })[] {
  return stocks
    .map((stock) => {
      const best = stock.results
        .filter((r) => r.screen !== "netnet")
        .sort((a, b) => Number(b.passed) - Number(a.passed) || b.score - a.score)[0];
      return { ...stock, best: best! };
    })
    .filter(({ best }) => best && (best.passed || best.score >= config.funnel.minScore))
    .sort((a, b) => b.best.score - a.best.score || Number(b.best.passed) - Number(a.best.passed) || a.ticker.localeCompare(b.ticker))
    .slice(0, config.funnel.maxCandidates);
}
