import type { MemoRecord } from "../analysts/analyze.ts";
import { ANALYSTS, type AnalystName } from "../analysts/prompts.ts";

/** What the chair needs from a saved memo. */
export type StoredMemo = Pick<MemoRecord,
  "ticker" | "analyst" | "answer" | "checks" | "normal_pe" | "buy_below" | "fact_sheet" | "price" | "price_date" | "error">;

export interface Vote {
  analyst: AnalystName;
  memo: StoredMemo | null;
  /** Null for a Pass, a failed memo or one without a price. */
  buyBelow: number | null;
  /** How far the price must fall to reach that, from 0 (already there) to 1 (no price would do). */
  drop: number;
}
export interface Ranked { ticker: string; name: string; price: number; priceDate: string; votes: Vote[]; under: number; averageDrop: number }

/**
 * Ranks by how many analysts' price limits are met, then by how far the
 * price is from the others. No model is involved. Conviction is left
 * out because the analysts give almost everything a 3.
 */
export function rank(memos: StoredMemo[]): Ranked[] {
  return [...new Set(memos.map((m) => m.ticker))]
    .map((ticker) => {
      const own = memos.filter((m) => m.ticker === ticker);
      const { price, price_date: priceDate, fact_sheet } = own[0]!;
      const votes = ANALYSTS.map((analyst): Vote => {
        const memo = own.find((m) => m.analyst === analyst) ?? null;
        const buyBelow = memo?.answer && memo.answer.verdict !== "PASS" ? memo.buy_below : null;
        return { analyst, memo, buyBelow, drop: buyBelow === null ? 1 : Math.max(0, 1 - buyBelow / price) };
      });
      const averageDrop = votes.reduce((sum, v) => sum + v.drop, 0) / votes.length;
      // The first line of a fact sheet is "Name (TICKER)".
      const name = fact_sheet.split("\n")[0]!.replace(/ \([^()]*\)$/, "");
      return { ticker, name, price, priceDate, votes, under: votes.filter((v) => v.drop === 0).length, averageDrop };
    })
    .sort((a, b) => b.under - a.under || a.averageDrop - b.averageDrop || a.ticker.localeCompare(b.ticker));
}
