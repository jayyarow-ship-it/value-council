import { mkdir, readdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { explain, main, positive } from "./args.ts";
import { analystConfig, type ModelName } from "../../config/analysts.ts";
import { councilConfig } from "../../config/council.ts";
import { sendWith } from "../analysts/analyze.ts";
import { Budget } from "../analysts/budget.ts";
import { FOOTER } from "../analysts/report.ts";
import { chair, chairCost, chairMaterial, chairPick } from "../council/chair.ts";
import { rank } from "../council/rank.ts";
import { councilHtml, voteCell } from "../council/report.ts";
import { connect, loadMemos, saveCouncil } from "../db/repo.ts";
import { scorecardConfig } from "../../config/scorecard.ts";
import { openIdeas, requireScorecard } from "../db/ideas.ts";
import { analystIdeas, chairPlan, describePlan, type NewIdea } from "../ideas/plan.ts";
import { daysBetween, today } from "../lib/dates.ts";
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
    const asOf = today();
    await requireScorecard(db); // before the chair is paid for
    const { memos, latest, leftOut } = await loadMemos(db, config.maxMemoAgeDays, values.run);
    for (const reason of leftOut) console.log(`Left out ${reason}. Run npm run analyze on it again`);
    if (!memos.some((m) => m.buy_below !== null)) {
      throw new Error(`No memos with buy-below prices ${values.run ? `in run ${values.run}` : `in the last ${config.maxMemoAgeDays} days`}. Run npm run analyze first`);
    }
    const ranked = rank(memos, latest);
    const runs = [...new Set(memos.map((m) => m.run_id))];
    console.log(`\nRanking ${ranked.length} stocks from ${runs.length} ${runs.length === 1 ? "run" : "runs"}`);
    console.table(ranked.map((r) => ({
      Ticker: r.ticker, Today: r.price.toFixed(2), ...Object.fromEntries(r.votes.map((v) => [v.analyst, voteCell(v)])), "Limits met": `${r.under} of ${r.votes.length}`,
    })));
    const stale = ranked.filter((r) => daysBetween(r.priceDate, asOf) > config.maxPriceAgeDays);
    if (stale.length) {
      const oldest = stale.map((r) => r.priceDate).sort()[0];
      console.log(`Some prices are from as far back as ${oldest}. To update them: npm run load:prices -- --ticker ${stale.map((r) => r.ticker).join(",")}`);
    }
    console.log(`Chair: ${model.id}, expected cost about $${chairCost(chairMaterial(ranked, config.top), model).toFixed(2)}, limit $${limit.toFixed(2)}`);
    if (values["dry-run"]) return console.log("Dry run: nothing was sent or spent");

    let council;
    try {
      council = await chair(sendWith(new Anthropic()), ranked, model, config, new Budget(limit));
    } catch (error) {
      throw explain(error as Error);
    }
    const id = await saveCouncil(db, values.run ? runs[0]! : null, config, ranked, council);

    const wanted: NewIdea[] = analystIdeas(ranked, asOf, scorecardConfig);
    const picked = chairPick(council.answer, ranked);
    if (picked) {
      const { summary, key_assumption } = council.answer!.stocks.find((s) => s.ticker === picked.ticker)!;
      wanted.push({
        source: "chair", ticker: picked.ticker, short: false, opened: asOf, thesis: summary, wrong_if: key_assumption,
        ...chairPlan(picked, scorecardConfig), memo_id: null, council_id: id,
      });
    }
    const opened = await openIdeas(db, wanted, asOf);

    await mkdir("memos", { recursive: true });
    const saved = await readdir("memos");
    const folders = new Map(runs.flatMap((run) => {
      const folder = saved.find((name) => name.endsWith(`-${run.slice(0, 8)}`));
      return folder ? [[run, folder] as const] : [];
    }));
    const file = `memos/council-${asOf}-${id.slice(0, 8)}.html`;
    await writeFile(file, councilHtml(ranked, council, folders, asOf));

    if (council.answer) {
      console.log(`\n${council.answer.overview}\n`);
      council.answer.stocks.forEach((s, i) => console.log(`${i + 1}. ${s.ticker}: ${s.headline}`));
    }
    if (council.answer) console.log(`\nThe chair's pick: ${picked?.ticker ?? "nothing at today's prices"}`);
    if (opened.length) console.log("Logged on the scorecard:");
    for (const { idea } of opened) console.log(`  ${idea.ticker}, ${idea.source}: ${describePlan(idea, ranked.find((r) => r.ticker === idea.ticker)!.price)}`);
    for (const [ticker, problems] of Object.entries(council.problems)) console.log(`⚠ ${ticker || "Overview"}: ${problems.join("; ")}`);
    console.log(`\nSpent about $${council.cost_usd.toFixed(2)}`);
    if (council.error) throw new Error(`The chair failed: ${council.error}`);
    console.log(`Read the brief: open ${file}`);
    console.log(FOOTER);
  } finally {
    await db.end();
  }
});
