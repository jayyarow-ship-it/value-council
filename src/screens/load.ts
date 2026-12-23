import type { ScreenConfig } from "../../config/screens.ts";
import { loadScreenData, type Db } from "../db/repo.ts";
import type { Company } from "../types.ts";
import type { ScreenName } from "./result.ts";
import { ineligible, SCREENS, type Screened } from "./run.ts";
import { buildSnapshot, type Snapshot } from "./snapshot.ts";

export interface ScreenedCompany extends Screened { company: Company; snapshot: Snapshot }

/** Screens every company it can, and says why it skipped the rest. */
export async function screenCompanies(db: Db, companies: Company[], config: ScreenConfig, asOf: string, only?: ScreenName) {
  const stocks: ScreenedCompany[] = [];
  const skipped = new Map<string, string[]>();
  const skip = (reason: string, ticker: string) => skipped.set(reason, [...(skipped.get(reason) ?? []), ticker]);
  const screens = Object.entries(SCREENS).filter(([name]) => !only || name === only);
  for (const company of companies) {
    const { ticker } = company;
    if (company.skip_reason) {
      skip(company.skip_reason, ticker);
      continue;
    }
    const snapshot = buildSnapshot(await loadScreenData(db, company));
    if (!snapshot) {
      skip("prices or fundamentals not loaded", ticker);
      continue;
    }
    const reason = ineligible(snapshot, config, asOf);
    if (reason) skip(reason.replace(/ (is from|covers) .*/, " is out of date"), ticker);
    else stocks.push({ ticker, company, snapshot, results: screens.map(([, run]) => run(snapshot, config)) });
  }
  return { stocks, skipped };
}

export function printSkipped(skipped: Map<string, string[]>) {
  for (const [reason, list] of skipped) console.log(`  skipped, ${reason}: ${list.length <= 10 ? list.join(", ") : list.length}`);
}
