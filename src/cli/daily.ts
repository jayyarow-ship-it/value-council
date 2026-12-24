import { main } from "./args.ts";
import { councilConfig } from "../../config/council.ts";
import { scorecardConfig as config } from "../../config/scorecard.ts";
import { rank } from "../council/rank.ts";
import { exitAlerts, openIdeas, recordAlert, requireScorecard, scoreIdeas, updateTracked } from "../db/ideas.ts";
import { connect, loadMemos } from "../db/repo.ts";
import { analystIdeas, describePlan } from "../ideas/plan.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";
import { notify, waitFor } from "../lib/system.ts";
import { loadPrices } from "../prices/load.ts";
import { QuotaExceededError } from "../prices/provider.ts";
import { quickTiingo } from "../prices/tiingo.ts";

/** Free: prices and rules only. Speaks up when a stock reaches an analyst's price or an idea reaches its exit. */
main(async () => {
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    await waitFor(() => requireScorecard(db));
    const asOf = today();
    console.log(`\nDaily check, ${new Date().toLocaleString()}`);
    const provider = quickTiingo();
    const watched = [...new Set((await loadMemos(db, councilConfig.maxMemoAgeDays)).memos.map((m) => m.ticker))];
    for (const ticker of watched) {
      try {
        await loadPrices(db, provider, ticker);
      } catch (error) {
        console.warn(`${ticker}: no new price, ${(error as Error).message}`);
        if (error instanceof QuotaExceededError) break;
      }
    }
    await updateTracked(db, provider, asOf, console.warn);

    const { memos, latest } = await loadMemos(db, councilConfig.maxMemoAgeDays);
    const ranked = rank(memos, latest);
    const messages: string[] = [];
    for (const { idea } of await openIdeas(db, analystIdeas(ranked, asOf, config), asOf)) {
      const { price } = ranked.find((r) => r.ticker === idea.ticker)!;
      messages.push(`${idea.ticker} at $${price.toFixed(2)} is within ${idea.source}'s limit`);
      console.log(`  ${idea.ticker}, ${idea.source}: ${describePlan(idea, price)}`);
    }
    for (const { key, message } of exitAlerts(await scoreIdeas(db, asOf))) if (await recordAlert(db, key, message)) messages.push(message);

    for (const message of messages) {
      console.log(`⚠ ${message}`);
      await notify("Value Council", message);
    }
    if (!messages.length) console.log(`Nothing new. Watched ${watched.length} stocks`);
  } finally {
    await db.end();
  }
});
