/**
 * Rebuilds tests/fixtures from live data. The tests hard-code expected values for
 * these dates, so moving a date means working those out again.
 *   SEC_USER_AGENT=... TIINGO_API_KEY=... npx tsx scripts/make-fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { EdgarClient } from "../src/edgar/client.ts";
import type { Fact } from "../src/edgar/parse.ts";
import * as T from "../src/edgar/tags.ts";
import { daysBetween } from "../src/lib/dates.ts";
import { requireEnv } from "../src/lib/env.ts";
import { TiingoProvider } from "../src/prices/tiingo.ts";

const COMPANIES: Record<string, { cik: number; asOf: string }> = {
  KO: { cik: 21344, asOf: "2026-12-18" },
  AAPL: { cik: 320193, asOf: "2026-12-18" },
  NUE: { cik: 73309, asOf: "2026-12-18" },
  MSN: { cik: 32621, asOf: "2026-12-18" },
};
const keep = new Set([
  ...Object.values(T.TAGS).flat(), ...T.COST_OF_REVENUE, ...T.CASH, ...T.SHORT_TERM_INVESTMENTS, ...T.TOTAL_LONG_TERM_DEBT,
  ...T.CURRENT_LONG_TERM_DEBT, ...T.SHORT_TERM_BORROWINGS, T.EQUITY_WITH_NCI, "DebtCurrent",
]);
const edgar = new EdgarClient(requireEnv("SEC_USER_AGENT"));
const tiingo = new TiingoProvider(requireEnv("TIINGO_API_KEY"), 3600);

for (const [ticker, { cik, asOf }] of Object.entries(COMPANIES)) {
  const doc = await edgar.companyFacts(cik);
  const usable = (f: Fact) => f.filed <= asOf && f.form.startsWith("10-K") && (!f.start || daysBetween(f.start, f.end) >= 350);
  const slim = (f: Fact) => ({ ...(f.start && { start: f.start }), end: f.end, val: f.val, accn: f.accn, form: f.form, filed: f.filed });
  const trim = (group: string, wanted: (tag: string) => boolean, filter: (f: Fact) => boolean) =>
    Object.fromEntries(
      Object.entries(doc.facts[group] ?? {})
        .filter(([tag]) => wanted(tag))
        .map(([tag, { units }]) => [tag, { units: Object.fromEntries(Object.entries(units).map(([u, fs]) => [u, fs.filter(filter).map(slim)])) }]),
    );
  const facts = {
    dei: trim("dei", (t) => t === "EntityCommonStockSharesOutstanding", (f) => f.filed <= asOf),
    "us-gaap": trim("us-gaap", (t) => keep.has(t) || T.DEBT_EVIDENCE.test(t), usable),
  };
  const { closes, splits } = await tiingo.history(ticker, "2005-01-01");
  const past = closes.filter((c) => c.date <= asOf);
  // Only the closes the screens look at: the latest, and the last one before each fiscal year end.
  const kept = past.filter((c, i) => i === past.length - 1 || (/-(03|08|09|12)-/.test(c.date) && past[i + 1]!.date.slice(0, 7) !== c.date.slice(0, 7)));
  const body = { ticker, asOf, closes: kept, splits: splits.filter((s) => s.date <= asOf), doc: { cik, entityName: doc.entityName, facts } };
  writeFileSync(new URL(`../tests/fixtures/${ticker}.json`, import.meta.url), JSON.stringify(body) + "\n");
}
