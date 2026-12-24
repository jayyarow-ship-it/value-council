import { readdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { main } from "./args.ts";
import { councilConfig } from "../../config/council.ts";
import { weeklyConfig as config } from "../../config/scorecard.ts";
import { screenConfig } from "../../config/screens.ts";
import { requireScorecard } from "../db/ideas.ts";
import { connect, listCompanies, loadMemos, type Db } from "../db/repo.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";
import { notify, openPage, run, waitFor } from "../lib/system.ts";
import { screenCompanies } from "../screens/load.ts";
import { profitJump } from "../screens/one-off.ts";
import { funnel } from "../screens/run.ts";

/** Runs one of the other commands as its own program, so a problem in one doesn't stop the rest. */
const step = async (name: string, ...args: string[]) => {
  console.log(`\n=== ${name} ${args.join(" ")}`);
  return (await run(process.execPath, ["--import", "tsx", `src/cli/${name}.ts`, ...args])) === 0;
};

async function candidates(db: Db, maxPriceAgeDays: number) {
  const settings = { ...screenConfig, universe: { ...screenConfig.universe, maxPriceAgeDays } };
  const { stocks } = await screenCompanies(db, await listCompanies(db), settings, today());
  return funnel(stocks, settings).map(({ ticker }) => stocks.find((s) => s.ticker === ticker)!);
}
const recentlyRead = async (db: Db) => new Set((await loadMemos(db, councilConfig.maxMemoAgeDays)).memos.map((m) => m.ticker));

/** The best candidates nobody has read lately, leaving out ones that may only look cheap. */
async function picks(db: Db, maxPriceAgeDays: number) {
  const read = await recentlyRead(db);
  return (await candidates(db, maxPriceAgeDays)).filter((s) => !read.has(s.ticker) && !profitJump(s.snapshot, screenConfig)).slice(0, config.newStocks).map((s) => s.ticker);
}

main(async () => {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  const problems: string[] = [];
  try {
    await waitFor(() => requireScorecard(db));
    console.log(`\nWeekly run, ${new Date().toLocaleString()}`);
    const limit = (config.analystSpend + config.chairSpend).toFixed(2);
    if (values["dry-run"]) {
      console.log(`Would analyze: ${(await picks(db, config.maxPriceAgeDays)).join(", ") || "nothing new"} (new prices could change this)`);
      return console.log(`Spending limit $${limit}. Dry run: nothing was sent or spent`);
    }
    const refresh = [...new Set([...(await recentlyRead(db)), ...(await candidates(db, config.maxPriceAgeDays)).map((s) => s.ticker)])];
    if (refresh.length) {
      if (!(await step("load-fundamentals", "--ticker", refresh.join(",")))) problems.push("some company reports didn't load");
      if (!(await step("load-prices", "--ticker", refresh.join(",")))) problems.push("some prices didn't load");
    }
    const chosen = await picks(db, screenConfig.universe.maxPriceAgeDays);
    if (!chosen.length) console.log("\nNo new stocks to analyze");
    else if (!(await step("analyze", "--ticker", chosen.join(","), "--max-spend", String(config.analystSpend)))) problems.push("the analysts didn't finish");

    const briefs = async () => new Set((await readdir("memos").catch(() => [] as string[])).filter((f) => f.startsWith("council-")));
    const before = await briefs();
    if (!(await step("council", "--max-spend", String(config.chairSpend)))) problems.push("the chair didn't finish");
    if (!(await step("scorecard"))) problems.push("the scorecard didn't finish");
    const brief = [...(await briefs())].find((f) => !before.has(f));
    if (brief) await openPage(`memos/${brief}`);
    await notify("Value Council", problems.length ? `Weekly run finished with problems: ${problems.join(", ")}` : "Your weekly brief is ready");
    console.log(problems.length ? `\nFinished with problems: ${problems.join(", ")}` : "\nWeekly run finished");
    if (problems.length) process.exitCode = 1;
  } catch (error) {
    await notify("Value Council", "The weekly run stopped early. See logs/weekly.log");
    throw error;
  } finally {
    await db.end();
  }
});
