import { parseArgs } from "node:util";
import { main, parseTickers } from "./args.ts";
import { connect, staleTickers } from "../db/repo.ts";
import { requireEnv } from "../lib/env.ts";
import { loadPrices } from "../prices/load.ts";
import { QuotaExceededError, UnknownTickerError } from "../prices/provider.ts";
import { TiingoProvider } from "../prices/tiingo.ts";

main(async () => {
  const { values } = parseArgs({ options: { ticker: { type: "string" }, "max-age-hours": { type: "string", default: "20" } } });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const perHour = Number(process.env.TIINGO_REQUESTS_PER_HOUR || 50);
    if (!(perHour > 0)) throw new Error("TIINGO_REQUESTS_PER_HOUR must be a positive number");
    const provider = new TiingoProvider(requireEnv("TIINGO_API_KEY"), perHour);
    const tickers = parseTickers(values.ticker);
    const queue = await staleTickers(db, "prices_loaded_at", tickers ? 0 : Number(values["max-age-hours"]), tickers);
    console.log(`Loading ${queue.length} tickers at ${perHour} an hour (about ${(queue.length / perHour).toFixed(1)} hours)`);

    let done = 0;
    const failed: string[] = [];
    for (const ticker of queue) {
      try {
        const { closes, splits } = await loadPrices(db, provider, ticker);
        done++;
        console.log(`${ticker.padEnd(6)} ${closes} closes, ${splits} splits`);
      } catch (error) {
        if (error instanceof QuotaExceededError) {
          console.error(`Tiingo quota reached after ${done}. Run again once it resets to continue.\n${error.message}`);
          process.exitCode = 1;
          return;
        }
        failed.push(ticker);
        console.error(`${ticker.padEnd(6)} ${error instanceof UnknownTickerError ? "not on Tiingo" : (error as Error).message}`);
      }
    }
    console.log(`Done: ${done} loaded, ${failed.length} failed${failed.length ? ` (${failed.join(", ")})` : ""}`);
    if (failed.length) process.exitCode = 1;
  } finally {
    await db.end();
  }
});
