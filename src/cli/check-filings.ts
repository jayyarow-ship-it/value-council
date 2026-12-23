/** Shows what was read from each company's 10-K, so a bad read is caught before paying for analysis. */
import { parseArgs } from "node:util";
import { main, parseTickers } from "./args.ts";
import { connect, listCompanies } from "../db/repo.ts";
import { EdgarClient } from "../edgar/client.ts";
import { loadFiling } from "../filings/load.ts";
import { SECTION_IDS } from "../filings/sections.ts";
import { requireEnv } from "../lib/env.ts";

/** Different industries, sizes and filing software. */
const VARIED = "DECK,BKE,AZZ,KO,AAPL,NUE,DIS,NVDA,FDS,LULU";

main(async () => {
  const { values } = parseArgs({ options: { ticker: { type: "string", default: VARIED } } });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const edgar = new EdgarClient(requireEnv("SEC_USER_AGENT"));
    const companies = await listCompanies(db, parseTickers(values.ticker));
    let complete = 0;
    for (const { ticker, cik } of companies) {
      try {
        const filing = await loadFiling(db, edgar, cik, true);
        console.log(`\n${ticker}, year ended ${filing.period_end}`);
        let found = 0;
        for (const id of SECTION_IDS) {
          const text = filing.sections[id];
          if (text) found++;
          const words = text?.split(/\s+/) ?? [];
          console.log(text
            ? `  ✓ Item ${id.padEnd(2)} ${String(words.length).padStart(6)} words: "${words.slice(0, 9).join(" ")} … ${words.slice(-9).join(" ")}"`
            : `  ✗ Item ${id.padEnd(2)} not found`);
        }
        if (found === SECTION_IDS.length) complete++;
      } catch (error) {
        console.error(`\n${ticker}: ${(error as Error).message}`);
      }
    }
    console.log(`\nAll three sections found for ${complete} of ${companies.length} companies`);
  } finally {
    await db.end();
  }
});
