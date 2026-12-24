import pg from "pg";
import type { MemoRecord } from "../analysts/analyze.ts";
import type { Filing } from "../filings/load.ts";
import type { ScreenResult } from "../screens/result.ts";
import { METRICS, type Close, type Company, type FundamentalYear, type Split } from "../types.ts";

/** Satisfied by pg.Pool, and by PGlite in tests. */
export interface Db {
  query<T = any>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
}

pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value); // keep dates as yyyy-mm-dd strings
export const connect = (url: string) => new pg.Pool({ connectionString: url, max: 4 });

/** Inserts rows as one JSON parameter, updating the non-key columns on conflict. */
async function upsert(db: Db, table: string, keys: string[], columns: string[], rows: object[]) {
  if (!rows.length) return;
  const updates = columns.filter((c) => !keys.includes(c)).map((c) => `${c} = excluded.${c}`).join(", ");
  await db.query(
    `insert into ${table} (${columns.join(", ")})
     select ${columns.join(", ")} from jsonb_populate_recordset(null::${table}, $1::jsonb)
     on conflict (${keys.join(", ")}) do update set ${updates}`,
    [JSON.stringify(rows)],
  );
}

export type NewCompany = Pick<Company, "ticker" | "cik" | "name" | "sector" | "industry" | "index_name">;

/** Replaces the active universe. Companies that left keep their history but go inactive. */
export async function saveUniverse(db: Db, companies: NewCompany[]) {
  await upsert(db, "companies", ["ticker"], ["ticker", "cik", "name", "sector", "industry", "index_name"], companies);
  await db.query("update companies set active = (ticker = any($1::text[]))", [companies.map((c) => c.ticker)]);
}

export async function listCompanies(db: Db, tickers?: string[]): Promise<Company[]> {
  const { rows } = await db.query<Company>(
    `select ticker, cik, name, sector, industry, index_name, sic, skip_reason, shares_out_latest,
            shares_out_filed::text as shares_out_filed
     from companies where active and ($1::text[] is null or ticker = any($1)) order by ticker`,
    [tickers ?? null],
  );
  return rows;
}

/** Oldest first, so an interrupted load carries on where it stopped. */
export async function staleTickers(db: Db, column: "fundamentals_loaded_at" | "prices_loaded_at", maxAgeHours: number, tickers?: string[]) {
  const { rows } = await db.query<{ ticker: string }>(
    `select ticker from companies
     where active and ($1::text[] is null or ticker = any($1))
       and (${column} is null or ${column} < now() - make_interval(hours => $2::int))
       and (${column === "prices_loaded_at" ? "skip_reason is null" : "true"})
     order by ${column} nulls first, ticker`,
    [tickers ?? null, maxAgeHours],
  );
  return rows.map((r) => r.ticker);
}

export async function saveFundamentals(
  db: Db,
  cik: number,
  years: FundamentalYear[],
  info: { sic: number | null; skipReason: string | null; latestShares: { shares: number; filed: string } | null },
) {
  const columns = ["cik", "period_end", "fiscal_year", "filed", ...METRICS, "per_share_filed", "notes"];
  await upsert(db, "fundamentals_annual", ["cik", "period_end"], columns, years.map((y) => ({ cik, ...y })));
  await db.query(
    `update companies set sic = $2, skip_reason = $3, shares_out_latest = $4, shares_out_filed = $5,
            fundamentals_loaded_at = now() where cik = $1`,
    [cik, info.sic, info.skipReason, info.latestShares?.shares ?? null, info.latestShares?.filed ?? null],
  );
}

export async function lastPriceDate(db: Db, ticker: string): Promise<string | null> {
  const { rows } = await db.query<{ date: string | null }>("select max(date)::text as date from prices_daily where ticker = $1", [ticker]);
  return rows[0]?.date ?? null;
}

export async function savePrices(db: Db, ticker: string, closes: Close[], splits: Split[]) {
  await upsert(db, "prices_daily", ["ticker", "date"], ["ticker", "date", "close"], closes.map((c) => ({ ticker, ...c })));
  await upsert(db, "splits", ["ticker", "date"], ["ticker", "date", "factor"], splits.map((s) => ({ ticker, ...s })));
  await db.query("update companies set prices_loaded_at = now() where ticker = $1", [ticker]);
}

export async function loadScreenData(db: Db, company: Company) {
  const [years, closes, splits] = await Promise.all([
    db.query<FundamentalYear>(
      `select period_end::text as period_end, fiscal_year, filed::text as filed, ${METRICS.join(", ")}, per_share_filed, notes
       from fundamentals_annual where cik = $1 order by fundamentals_annual.period_end desc`,
      [company.cik],
    ),
    db.query<Close>("select date::text as date, close from prices_daily where ticker = $1 order by prices_daily.date", [company.ticker]),
    db.query<Split>("select date::text as date, factor from splits where ticker = $1 order by splits.date", [company.ticker]),
  ]);
  return {
    ticker: company.ticker,
    years: years.rows,
    closes: closes.rows,
    splits: splits.rows,
    latestShares:
      company.shares_out_latest !== null && company.shares_out_filed !== null
        ? { shares: company.shares_out_latest, filed: company.shares_out_filed }
        : null,
  };
}

export async function saveRun(db: Db, config: object, stocks: { ticker: string; results: ScreenResult[] }[]): Promise<string> {
  const { rows } = await db.query<{ run_id: string }>("insert into screen_runs (config) values ($1::jsonb) returning run_id", [JSON.stringify(config)]);
  const runId = rows[0]!.run_id;
  await upsert(
    db, "screen_results", ["run_id", "ticker", "screen"],
    ["run_id", "ticker", "screen", "passed", "score", "metrics_json"],
    stocks.flatMap(({ ticker, results }) =>
      results.map((r) => ({
        run_id: runId, ticker, screen: r.screen, passed: r.passed, score: r.score,
        metrics_json: { tests: r.tests, tags: r.tags ?? {} },
      })),
    ),
  );
  return runId;
}

export async function getFiling(db: Db, accession: string): Promise<Filing | null> {
  const { rows } = await db.query<Filing>(
    `select accession, cik, form, period_end::text as period_end, filed::text as filed, url, sections
     from filings where accession = $1`,
    [accession],
  );
  return rows[0] ?? null;
}

export const saveFiling = (db: Db, filing: Filing) =>
  upsert(db, "filings", ["accession"], ["accession", "cik", "form", "period_end", "filed", "url", "sections"], [filing]);

export async function startAnalystRun(db: Db, config: object): Promise<string> {
  const { rows } = await db.query<{ run_id: string }>("insert into analyst_runs (config) values ($1::jsonb) returning run_id", [JSON.stringify(config)]);
  return rows[0]!.run_id;
}

/** A plain insert: past memos can't be overwritten. */
export async function saveMemo(db: Db, runId: string, memo: MemoRecord) {
  const row = {
    ...memo, run_id: runId,
    verdict: memo.answer?.verdict ?? null, conviction: memo.answer?.conviction ?? null,
    memo_md: memo.answer?.memo_md ?? null, memo_json: memo.answer && { ...memo.answer, normal_pe: memo.normal_pe, buy_below: memo.buy_below },
  };
  const columns = ["run_id", "ticker", "analyst", "model", "verdict", "conviction", "memo_md", "memo_json", "checks",
    "fact_sheet", "price", "price_date", "accession", "usage", "cost_usd", "error"];
  await db.query(
    `insert into memos (${columns.join(", ")}) select ${columns.join(", ")} from jsonb_populate_record(null::memos, $1::jsonb)`,
    [JSON.stringify(row)],
  );
}
