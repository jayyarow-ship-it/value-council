import type { Close, Split } from "../types.ts";

export interface PriceHistory {
  /** Oldest first, not split-adjusted. */
  closes: Close[];
  splits: Split[];
  /** One for each close, adjusted for dividends and splits. */
  adjusted: number[];
}

/** Implement this to swap the price feed. */
export interface PriceProvider {
  history(ticker: string, from: string): Promise<PriceHistory>;
}

export class QuotaExceededError extends Error {}
export class UnknownTickerError extends Error {}
