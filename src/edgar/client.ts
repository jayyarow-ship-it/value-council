import { createHttp, type HttpGet } from "../lib/http.ts";
import type { FilingRef } from "../filings/load.ts";
import type { CompanyFacts } from "./parse.ts";

const pad = (cik: number) => String(cik).padStart(10, "0");

export class EdgarClient {
  private readonly get: HttpGet;
  constructor(userAgent: string, fetchFn?: typeof fetch) {
    // SEC allows 10 requests a second; stay under it.
    this.get = createHttp({ headers: { "User-Agent": userAgent }, minIntervalMs: 150, fetchFn });
  }

  async companyFacts(cik: number): Promise<CompanyFacts> {
    return JSON.parse(await this.get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(cik)}.json`));
  }

  async sic(cik: number): Promise<number | null> {
    const doc = JSON.parse(await this.get(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`));
    return Number(doc.sic) || null;
  }

  /** The newest original 10-K. Amendments are skipped because most only add a few pages. */
  async latestAnnualReport(cik: number): Promise<FilingRef | null> {
    type Page = Record<"form" | "accessionNumber" | "primaryDocument" | "filingDate" | "reportDate", string[]>;
    const find = (page: Page): FilingRef | null => {
      const i = page.form.findIndex((f) => f === "10-K" || f === "10-KT"); // newest first
      if (i < 0) return null;
      const accession = page.accessionNumber[i]!;
      return {
        accession, form: page.form[i]!, period_end: page.reportDate[i]!, filed: page.filingDate[i]!,
        url: `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-", "")}/${page.primaryDocument[i]}`,
      };
    };
    const { filings } = JSON.parse(await this.get(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`));
    let found = find(filings.recent);
    // Companies that file a lot have their older filings on separate pages.
    for (const page of filings.files ?? []) {
      if (found) break;
      found = find(JSON.parse(await this.get(`https://data.sec.gov/submissions/${page.name}`)));
    }
    return found;
  }

  document(url: string): Promise<string> {
    return this.get(url);
  }

  /** Ticker (dash form) -> CIK for every listed company. */
  async tickerMap(): Promise<Map<string, number>> {
    const doc: Record<string, { cik_str: number; ticker: string }> = JSON.parse(
      await this.get("https://www.sec.gov/files/company_tickers.json"),
    );
    return new Map(Object.values(doc).map((c) => [c.ticker, c.cik_str]));
  }
}
