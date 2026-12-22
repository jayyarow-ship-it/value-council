import * as cheerio from "cheerio";

export const INDEX_PAGES = {
  sp500: "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies",
  sp400: "https://en.wikipedia.org/wiki/List_of_S%26P_400_companies",
  sp600: "https://en.wikipedia.org/wiki/List_of_S%26P_600_companies",
} as const;

export interface Constituent {
  ticker: string;
  name: string;
  sector: string | null;
  industry: string | null;
  cik: number | null;
}

export function parseConstituents(html: string): Constituent[] {
  const $ = cheerio.load(html);
  const table = $("#constituents");
  const headers = table.find("tr").first().find("th").map((_, th) => $(th).text().trim()).get();
  const column = (pattern: RegExp) => headers.findIndex((h) => pattern.test(h));
  const [ticker, name, sector, industry, cik] =
    [/^Symbol/, /^(Security|Company)/, /Sector$/, /Sub-Industry$/, /^CIK/].map(column) as [number, number, number, number, number];
  if ([ticker, name, sector, industry].includes(-1)) throw new Error(`Unexpected constituent columns: ${headers.join(", ")}`);

  return table.find("tr").slice(1).map((_, tr) => {
    const cells = $(tr).find("td");
    const text = (i: number) => (i < 0 ? "" : cells.eq(i).text().trim());
    if (!text(ticker)) return null;
    // The S&P 400 page has no CIK column, only links to EDGAR.
    const link = $(tr).find('a[href*="sec.gov"]').attr("href")?.match(/CIK=(\d+)/i)?.[1];
    return {
      ticker: text(ticker).replaceAll(".", "-"),
      name: text(name),
      sector: text(sector) || null,
      industry: text(industry) || null,
      cik: Number(text(cik)) || Number(link) || null,
    };
  }).get();
}
