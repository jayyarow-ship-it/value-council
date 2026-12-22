import { addDays, daysBetween, today } from "../lib/dates.ts";
import type { Close } from "../types.ts";
import type { Db } from "../db/repo.ts";
import { lastPriceDate, savePrices } from "../db/repo.ts";
import type { PriceProvider } from "./provider.ts";

const HISTORY_START = "2005-01-01";
const DAILY_WINDOW_DAYS = 45;

/** Keeps every recent close but only month-ends further back, which is all the screens need. */
export function thinCloses(closes: Close[], asOf: string): Close[] {
  return closes.filter((c, i) => {
    const next = closes[i + 1];
    return !next || daysBetween(c.date, asOf) <= DAILY_WINDOW_DAYS || next.date.slice(0, 7) !== c.date.slice(0, 7);
  });
}

export async function loadPrices(db: Db, provider: PriceProvider, ticker: string, asOf = today()) {
  const last = await lastPriceDate(db, ticker);
  // Overlap a few days so a corrected close or a late split is picked up.
  const { closes, splits } = await provider.history(ticker, last ? addDays(last, -7) : HISTORY_START);
  const kept = thinCloses(closes, asOf);
  await savePrices(db, ticker, kept, splits);
  return { closes: kept.length, splits: splits.length };
}
