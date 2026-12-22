import { describe, expect, it } from "vitest";
import { EdgarClient } from "../src/edgar/client.ts";
import { fiscalYear, latestSharesOutstanding, parseCompanyFacts, type CompanyFacts, type Fact } from "../src/edgar/parse.ts";

const year = (end: string, val: number, over: Partial<Fact> = {}): Fact => {
  const y = Number(end.slice(0, 4));
  return { start: `${y}-01-01`, end, val, accn: `a${y}`, form: "10-K", filed: `${y + 1}-02-15`, ...over };
};
const instant = (end: string, val: number, over: Partial<Fact> = {}) => {
  const { start: _, ...fact } = year(end, val, over);
  return fact;
};
const doc = (tags: Record<string, Fact[]>, cover: Fact[] = []): CompanyFacts => ({
  cik: 1, entityName: "Test",
  facts: {
    dei: { EntityCommonStockSharesOutstanding: { units: { shares: cover } } },
    "us-gaap": Object.fromEntries(Object.entries(tags).map(([t, f]) => [t, { units: { [/PerShare/.test(t) ? "USD/shares" : "USD"]: f } }])),
  },
});
const END = "2025-12-31";
const only = (tags: Record<string, Fact[]>) => parseCompanyFacts(doc({ NetIncomeLoss: [year(END, 10)], ...tags }))[0]!;

describe("parseCompanyFacts", () => {
  it("uses the latest restatement but remembers the first filing date", () => {
    const [row] = parseCompanyFacts(doc({ NetIncomeLoss: [year(END, 10), year(END, 9, { filed: "2027-02-15", accn: "a2026" })] }));
    expect(row).toMatchObject({ net_income: 9, filed: "2026-02-15" });
  });
  it("ignores quarters and other forms", () => {
    const rows = parseCompanyFacts(doc({
      NetIncomeLoss: [
        year(END, 10), year(END, 3, { start: "2025-10-01" }),
        year("2025-09-30", 8, { start: "2024-10-01", form: "10-Q" }),
      ],
    }));
    expect(rows.map((r) => [r.period_end, r.net_income])).toEqual([[END, 10]]);
  });
  it("drops stray twelve-month periods between year ends", () => {
    const rows = parseCompanyFacts(doc({
      NetIncomeLoss: [year(END, 10), year("2024-12-31", 9)],
      NetCashProvidedByUsedInOperatingActivities: [year("2025-06-30", 1, { start: "2024-07-01" })],
    }));
    expect(rows.map((r) => r.period_end)).toEqual([END, "2024-12-31"]);
  });
  it.each([
    ["2025-12-31", 2025], ["2022-01-01", 2021], ["2026-01-31", 2025], ["2023-06-03", 2022], ["2025-05-25", 2024], ["2025-06-30", 2025], ["2025-09-27", 2025],
  ])("a year ending %s is fiscal %i", (end, expected) => expect(fiscalYear(end)).toBe(expected));
  it("accepts a 53-week year", () => {
    expect(parseCompanyFacts(doc({ NetIncomeLoss: [year("2026-01-03", 5, { start: "2024-12-29" })] }))).toHaveLength(1);
  });

  it("takes the preferred tag, then falls back", () => {
    expect(only({ Revenues: [year(END, 100)], SalesRevenueNet: [year(END, 90)] }).revenue).toBe(100);
    expect(only({ SalesRevenueNet: [year(END, 90)] }).revenue).toBe(90);
  });
  it("derives gross profit, liabilities and long-term debt", () => {
    const row = only({
      Revenues: [year(END, 100)], CostOfRevenue: [year(END, 60)],
      Assets: [instant(END, 500)], StockholdersEquity: [instant(END, 200)],
      StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: [instant(END, 220)],
      LongTermDebt: [instant(END, 80)], LongTermDebtCurrent: [instant(END, 10)],
    });
    expect(row).toMatchObject({ gross_profit: 40, total_liabilities: 280, lt_debt: 70, st_debt: 10 });
    expect(row.notes).toHaveLength(3);
  });
  it("calls debt zero only when nothing points to borrowing", () => {
    const assets = { Assets: [instant(END, 1_000_000)] };
    expect(only(assets).lt_debt).toBe(0);
    expect(only({ ...assets, InterestPaidNet: [year(END, 500)] }).lt_debt).toBe(0); // immaterial
    expect(only({ ...assets, InterestPaidNet: [year(END, 50_000)] }).lt_debt).toBeNull();
    expect(only({ ...assets, SecuredDebt: [instant(END, 50_000)] }).lt_debt).toBeNull();
    expect(only({}).lt_debt).toBeNull(); // no balance sheet at all
  });
  it("matches cover-page shares to the filing, and finds the newest", () => {
    const cover = [
      instant("2026-01-31", 100, { accn: "a2025", filed: "2026-02-15" }),
      instant("2026-10-31", 95, { accn: "q3", form: "10-Q", filed: "2026-11-01" }),
    ];
    const d = doc({ NetIncomeLoss: [year(END, 10)] }, cover);
    expect(parseCompanyFacts(d)[0]!.shares_out).toBe(100);
    expect(latestSharesOutstanding(d)).toEqual({ shares: 95, filed: "2026-11-01" });
  });
  it("returns nothing for a filer without US GAAP data", () => {
    expect(parseCompanyFacts({ cik: 1, entityName: "IFRS", facts: { "ifrs-full": {} } })).toEqual([]);
  });
});

it("EdgarClient pads the CIK and identifies itself", async () => {
  let request: { url: string; agent: string | null } | undefined;
  const fetchFn = (async (url: string, init: RequestInit) => {
    request = { url, agent: new Headers(init.headers).get("user-agent") };
    return new Response('{"sic":"2080"}');
  }) as typeof fetch;
  expect(await new EdgarClient("app me@example.com", fetchFn).sic(21344)).toBe(2080);
  expect(request).toEqual({ url: "https://data.sec.gov/submissions/CIK0000021344.json", agent: "app me@example.com" });
});
