import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { explain, main, positive } from "./args.ts";
import { analystConfig, type ModelName } from "../../config/analysts.ts";
import { councilConfig } from "../../config/council.ts";
import { sendWith } from "../analysts/analyze.ts";
import { Budget } from "../analysts/budget.ts";
import { FOOTER } from "../analysts/report.ts";
import { chair, chairCost, chairMaterial } from "../council/chair.ts";
import { rank } from "../council/rank.ts";
import { councilHtml, voteCell } from "../council/report.ts";
import { connect, loadMemos, saveCouncil } from "../db/repo.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";

main(async () => {
  const { values } = parseArgs({
    options: {
      run: { type: "string" }, model: { type: "string", default: councilConfig.model }, top: { type: "string", default: String(councilConfig.top) },
      "max-spend": { type: "string", default: String(councilConfig.maxSpend) }, "dry-run": { type: "boolean", default: false },
    },
  });
  if (!Object.hasOwn(analystConfig.models, values.model)) throw new Error(`--model must be one of ${Object.keys(analystConfig.models).join(", ")}`);
  const model = analystConfig.models[values.model as ModelName];
  const config = { ...councilConfig, top: Math.ceil(positive("top", values.top)) };
  const limit = positive("max-spend", values["max-spend"]);
  if (values.run && !/^[0-9a-f-]{4,36}$/.test(values.run)) throw new Error("--run takes the code at the end of a memo folder's name, such as 46ab14c5");

  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const { runId, memos } = await loadMemos(db, values.run);
    const id = runId.slice(0, 8);
    if (!memos.some((m) => m.buy_below !== null)) {
      throw new Error(`Run ${id} has no buy-below prices to rank by. Run npm run analyze again, or pick another run with --run`);
    }
    const ranked = rank(memos);
    console.log(`\nRanking ${ranked.length} stocks from run ${id}`);
    console.table(ranked.map((r) => ({
      Ticker: r.ticker, Today: r.price.toFixed(2), ...Object.fromEntries(r.votes.map((v) => [v.analyst, voteCell(v)])), "Limits met": `${r.under} of ${r.votes.length}`,
    })));
    console.log(`Chair: ${model.id}, expected cost about $${chairCost(chairMaterial(ranked, config.top), model).toFixed(2)}, limit $${limit.toFixed(2)}`);
    if (values["dry-run"]) return console.log("Dry run: nothing was sent or spent");

    let council;
    try {
      council = await chair(sendWith(new Anthropic()), ranked, model, config, new Budget(limit));
    } catch (error) {
      throw explain(error as Error);
    }
    await saveCouncil(db, runId, config, ranked, council);

    const asOf = today();
    const saved = existsSync("memos") ? (await readdir("memos")).find((name) => name.endsWith(`-${id}`)) : undefined;
    const folder = `memos/${saved ?? `${asOf}-${id}`}`;
    await mkdir(folder, { recursive: true });
    const linked = new Set(ranked.map((r) => r.ticker).filter((t) => existsSync(`${folder}/${t}.html`)));
    await writeFile(`${folder}/council.html`, councilHtml(ranked, council, linked, asOf));

    if (council.answer) {
      console.log(`\n${council.answer.overview}\n`);
      council.answer.stocks.forEach((s, i) => console.log(`${i + 1}. ${s.ticker}: ${s.headline}`));
    }
    for (const [ticker, problems] of Object.entries(council.problems)) console.log(`⚠ ${ticker || "Overview"}: ${problems.join("; ")}`);
    console.log(`\nSpent about $${council.cost_usd.toFixed(2)}`);
    if (council.error) throw new Error(`The chair failed: ${council.error}`);
    console.log(`Read the brief: open ${folder}/council.html`);
    console.log(FOOTER);
  } finally {
    await db.end();
  }
});
