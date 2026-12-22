import { main } from "./args.ts";
import { connect } from "../db/repo.ts";
import { requireEnv } from "../lib/env.ts";
import { METRICS } from "../types.ts";

/** How much of each metric is filled in, for the latest year and the last ten. */
main(async () => {
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const { rows: [totals] } = await db.query(
      `select count(*)::int as companies, count(skip_reason)::int as skipped,
              count(fundamentals_loaded_at)::int as fundamentals, count(prices_loaded_at)::int as prices
       from companies where active`,
    );
    console.log(totals);
    const { rows } = await db.query(
      `with ranked as (
         select f.*, (select min(c.ticker) from companies c where c.cik = f.cik) as ticker,
                row_number() over (partition by cik order by period_end desc) as n
         from fundamentals_annual f
         where cik in (select cik from companies where active and skip_reason is null))
       select ${METRICS.map((m) => `
         round(100.0 * count(${m}) filter (where n = 1) / nullif(count(*) filter (where n = 1), 0), 1)::float as ${m}_latest,
         round(100.0 * count(${m}) filter (where n <= 10) / nullif(count(*) filter (where n <= 10), 0), 1)::float as ${m}_decade,
         (array_agg(ticker order by ticker) filter (where n = 1 and ${m} is null))[1:8] as ${m}_missing`).join(",")}
       from ranked`,
    );
    const r = rows[0]!;
    console.table(Object.fromEntries(METRICS.map((m) => [m, {
      "latest year %": r[`${m}_latest`], "last 10 years %": r[`${m}_decade`], "missing (first 8)": (r[`${m}_missing`] ?? []).join(" "),
    }])));
  } finally {
    await db.end();
  }
});
