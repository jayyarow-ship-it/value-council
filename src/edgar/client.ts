import { createHttp, type HttpGet } from "../lib/http.ts";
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

  /** Ticker (dash form) -> CIK for every listed company. */
  async tickerMap(): Promise<Map<string, number>> {
    const doc: Record<string, { cik_str: number; ticker: string }> = JSON.parse(
      await this.get("https://www.sec.gov/files/company_tickers.json"),
    );
    return new Map(Object.values(doc).map((c) => [c.ticker, c.cik_str]));
  }
}
