import { getFiling, saveFiling, type Db } from "../db/repo.ts";
import type { EdgarClient } from "../edgar/client.ts";
import { extractSections, SECTION_IDS, type Sections } from "./sections.ts";

export interface FilingRef { accession: string; form: string; period_end: string; filed: string; url: string }
export interface Filing extends FilingRef { cik: number; sections: Sections }

export const missingSections = (sections: Sections) =>
  SECTION_IDS.filter((id) => !sections[id]);

/** The latest 10-K, from the database if it's already there. */
export async function loadFiling(db: Db, edgar: Pick<EdgarClient, "latestAnnualReport" | "document">, cik: number, refresh = false): Promise<Filing> {
  const ref = await edgar.latestAnnualReport(cik);
  if (!ref) throw new Error("no 10-K found");
  const saved = refresh ? null : await getFiling(db, ref.accession);
  if (saved) return saved;
  const filing = { ...ref, cik, sections: extractSections(await edgar.document(ref.url)) };
  await saveFiling(db, filing);
  return filing;
}
