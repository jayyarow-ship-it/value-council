import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { screenConfig as config } from "../config/screens.ts";
import * as repo from "../src/db/repo.ts";
import { loadFundamentals } from "../src/edgar/load.ts";
import { loadPrices } from "../src/prices/load.ts";
import type { PriceProvider } from "../src/prices/provider.ts";
import { SCREENS } from "../src/screens/run.ts";
import { buildSnapshot } from "../src/screens/snapshot.ts";
import { parseConstituents } from "../src/universe/wikipedia.ts";
import { fixture, fixtureSnapshot } from "./helpers.ts";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const company = (ticker: string, cik: number, industry: string | null = null) =>
  ({ ticker, cik, name: ticker, sector: null, industry, index_name: "sp500" });
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n;
const fakePrices = (f: ReturnType<typeof fixture>) => {
  const from: string[] = [];
  const provider: PriceProvider = { history: async (_t, start) => (from.push(start), { closes: f.closes, splits: f.splits, adjusted: f.closes.map((c) => c.close) }) };
  return { provider, from };
};

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  for (const file of readdirSync(migrations).sort()) await db.exec(readFileSync(new URL(file, migrations), "utf8"));
}, 30_000);
beforeEach(() => db.exec("truncate companies, fundamentals_annual, screen_runs cascade"));

describe("database", () => {
  it("round-trips a company so it screens exactly as it would from memory, however often it's loaded", async () => {
    const f = fixture("AAPL");
    await repo.saveUniverse(db, [company("AAPL", 320193)]);
    const [apple] = await repo.listCompanies(db);
    const edgar = { companyFacts: async () => f.doc, sic: async () => 3571 };
    const { provider, from } = fakePrices(f);
    for (let i = 0; i < 2; i++) {
      await loadFundamentals(db, edgar, apple!);
      await loadPrices(db, provider, "AAPL", f.asOf);
    }
    expect(await count("fundamentals_annual")).toBe(20);
    expect(await count("splits")).toBe(f.splits.length);
    expect(await count("prices_daily")).toBe(f.closes.length);
    expect(from).toEqual(["2005-01-01", "2026-12-11"]); // full history once, then only what's new

    const [stored] = await repo.listCompanies(db, ["AAPL"]);
    const snapshot = buildSnapshot(await repo.loadScreenData(db, stored!))!;
    expect(snapshot).toEqual(fixtureSnapshot("AAPL"));

    const results = Object.values(SCREENS).map((run) => run(snapshot, config));
    await repo.saveRun(db, config, [{ ticker: "AAPL", results }]);
    const { rows } = await db.query<any>("select passed, score, metrics_json from screen_results where screen = 'lynch'");
    expect(rows[0]).toMatchObject({ passed: false, metrics_json: { tags: { category: "stalwart" } } });
  });

  it("flags a bank without downloading its filings", async () => {
    await repo.saveUniverse(db, [company("JPM", 19617, "Diversified Banks")]);
    const [jpm] = await repo.listCompanies(db);
    const edgar = { sic: async () => 6021, companyFacts: async () => { throw new Error("should not be called"); } };
    expect(await loadFundamentals(db, edgar, jpm!)).toEqual({ years: 0, skip: "bank or financial" });
    expect(await repo.staleTickers(db, "prices_loaded_at", 20)).toEqual([]);
  });

  it("deactivates companies that leave the index and resumes with the unloaded ones", async () => {
    await repo.saveUniverse(db, [company("A", 1), company("B", 2), company("C", 3)]);
    await repo.savePrices(db, "A", [{ date: "2026-01-02", close: 1 }], []);
    expect(await repo.staleTickers(db, "prices_loaded_at", 20)).toEqual(["B", "C"]);
    await repo.saveUniverse(db, [company("A", 1), company("B", 2)]);
    expect((await repo.listCompanies(db)).map((c) => c.ticker)).toEqual(["A", "B"]);
    expect(await count("companies")).toBe(3);
  });
});

describe("parseConstituents", () => {
  const page = (head: string, row: string) => `<table id="constituents"><tr>${head}</tr><tr>${row}</tr></table>`;
  const head = "<th>Symbol</th><th>Security</th><th>GICS Sector</th><th>GICS Sub-Industry</th>";
  it("reads the CIK column and converts share-class tickers", () => {
    const html = page(`${head}<th>CIK</th>`, "<td>BRK.B</td><td>Berkshire</td><td>Financials</td><td>Multi-Sector Holdings</td><td>0001067983</td>");
    expect(parseConstituents(html)).toEqual([{ ticker: "BRK-B", name: "Berkshire", sector: "Financials", industry: "Multi-Sector Holdings", cik: 1067983 }]);
  });
  it("falls back to the EDGAR link, and leaves a ticker-only link unresolved", () => {
    const row = (cik: string) => `<td>AA</td><td>Alcoa</td><td>Materials</td><td>Aluminum</td><td><a href="https://www.sec.gov/cgi-bin/browse-edgar?CIK=${cik}&amp;x=1">view</a></td>`;
    expect(parseConstituents(page(`${head}<th>SEC filings</th>`, row("1675149")))[0]!.cik).toBe(1675149);
    expect(parseConstituents(page(`${head}<th>SEC filings</th>`, row("AA")))[0]!.cik).toBeNull();
  });
  it("refuses a page whose layout changed", () => {
    expect(() => parseConstituents(page("<th>Foo</th>", "<td>x</td>"))).toThrow("Unexpected constituent columns");
  });
});
