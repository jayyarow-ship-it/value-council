import { main } from "./args.ts";
import { connect, saveUniverse, type NewCompany } from "../db/repo.ts";
import { EdgarClient } from "../edgar/client.ts";
import { requireEnv } from "../lib/env.ts";
import { createHttp } from "../lib/http.ts";
import { INDEX_PAGES, parseConstituents } from "../universe/wikipedia.ts";

main(async () => {
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const get = createHttp({ headers: { "User-Agent": "value-council" } });
    const found = new Map<string, Omit<NewCompany, "cik"> & { cik: number | null }>();
    for (const [index, url] of Object.entries(INDEX_PAGES)) {
      const rows = parseConstituents(await get(url));
      // A half-parsed page would deactivate hundreds of companies.
      const expected = Number(index.slice(2));
      if (rows.length < expected * 0.95) throw new Error(`${index}: found only ${rows.length} companies`);
      for (const row of rows) if (!found.has(row.ticker)) found.set(row.ticker, { ...row, index_name: index });
      console.log(`${index}: ${rows.length}`);
    }

    const companies = [...found.values()];
    if (companies.some((c) => c.cik === null)) {
      // Let a failure here stop the load: saving a partial list would deactivate the rest.
      const map = await new EdgarClient(requireEnv("SEC_USER_AGENT")).tickerMap();
      for (const c of companies) c.cik ??= map.get(c.ticker) ?? null;
    }
    const missing = companies.filter((c) => c.cik === null).map((c) => c.ticker);
    if (missing.length) console.warn(`No SEC ID for ${missing.length}, left out: ${missing.join(", ")}`);

    const known = companies.filter((c): c is NewCompany => c.cik !== null);
    await saveUniverse(db, known);
    console.log(`Saved ${known.length} companies`);
  } finally {
    await db.end();
  }
});
