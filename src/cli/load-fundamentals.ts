import { parseArgs } from "node:util";
import { main, parseTickers } from "./args.ts";
import { connect, listCompanies, staleTickers } from "../db/repo.ts";
import { EdgarClient } from "../edgar/client.ts";
import { loadFundamentals } from "../edgar/load.ts";
import { requireEnv } from "../lib/env.ts";

main(async () => {
  const { values } = parseArgs({ options: { ticker: { type: "string" }, "max-age-hours": { type: "string", default: "144" } } });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const edgar = new EdgarClient(requireEnv("SEC_USER_AGENT"));
    const tickers = parseTickers(values.ticker);
    const stale = await staleTickers(db, "fundamentals_loaded_at", tickers ? 0 : Number(values["max-age-hours"]), tickers);
    const byTicker = new Map((await listCompanies(db, stale)).map((c) => [c.ticker, c]));
    // Share classes such as GOOG and GOOGL have one set of filings.
    const queue = [...new Map(stale.map((t) => byTicker.get(t)!).map((c) => [c.cik, c])).values()];
    console.log(`Loading ${queue.length} companies`);

    let done = 0;
    const failed: string[] = [];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        try {
          const { years, skip } = await loadFundamentals(db, edgar, c);
          console.log(`${c.ticker.padEnd(6)} ${skip ? `skipped: ${skip}` : `${years} years`}`);
          done++;
        } catch (error) {
          failed.push(c.ticker);
          console.error(`${c.ticker.padEnd(6)} ${(error as Error).message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    console.log(`Done: ${done} loaded, ${failed.length} failed${failed.length ? ` (${failed.join(", ")})` : ""}`);
    if (failed.length) process.exitCode = 1;
  } finally {
    await db.end();
  }
});
