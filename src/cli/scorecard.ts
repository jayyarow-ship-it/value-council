import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { main } from "./args.ts";
import { scorecardConfig as config } from "../../config/scorecard.ts";
import { FOOTER } from "../analysts/report.ts";
import { requireScorecard, scoreIdeas, updateTracked } from "../db/ideas.ts";
import { connect } from "../db/repo.ts";
import { caution, ideaRows, scorecardHtml, summaryRows } from "../ideas/report.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";
import { quickTiingo } from "../prices/tiingo.ts";

main(async () => {
  const { values } = parseArgs({ options: { offline: { type: "boolean", default: false } } });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    await requireScorecard(db);
    const asOf = today();
    if (!values.offline) await updateTracked(db, quickTiingo(), asOf, console.warn);
    const scored = await scoreIdeas(db, asOf);
    if (!scored.length) return console.log("No ideas yet. The chair logs them when a price limit is met, or add one with npm run idea");
    console.table(summaryRows(scored, config));
    console.table(ideaRows(scored, config));
    console.log(caution(scored, config));
    await mkdir("memos", { recursive: true });
    await writeFile("memos/scorecard.html", scorecardHtml(scored, config, asOf));
    console.log("Read the page: open memos/scorecard.html");
    console.log(FOOTER);
  } finally {
    await db.end();
  }
});
