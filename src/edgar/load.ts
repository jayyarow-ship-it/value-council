import type { Db } from "../db/repo.ts";
import { saveFundamentals } from "../db/repo.ts";
import type { Company } from "../types.ts";
import { skipReason } from "../universe/skip.ts";
import type { EdgarClient } from "./client.ts";
import { latestSharesOutstanding, parseCompanyFacts } from "./parse.ts";

export async function loadFundamentals(db: Db, edgar: Pick<EdgarClient, "companyFacts" | "sic">, company: Company) {
  const sic = await edgar.sic(company.cik);
  const skip = skipReason(sic, company.industry);
  // Skipped companies never reach a screen, so don't download their filings.
  const doc = skip ? null : await edgar.companyFacts(company.cik);
  const years = doc ? parseCompanyFacts(doc) : [];
  await saveFundamentals(db, company.cik, years, {
    sic,
    skipReason: skip,
    latestShares: doc ? latestSharesOutstanding(doc) : null,
  });
  return { years: years.length, skip };
}
