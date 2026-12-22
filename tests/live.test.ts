/** Checks the real APIs still look the way the loaders expect. Run with `npm run test:live`. */
import { describe, expect, it } from "vitest";
import { EdgarClient } from "../src/edgar/client.ts";
import { parseCompanyFacts } from "../src/edgar/parse.ts";
import { requireEnv } from "../src/lib/env.ts";
import { TiingoProvider } from "../src/prices/tiingo.ts";

describe.runIf(process.env.LIVE)("live APIs", { timeout: 30_000 }, () => {
  it("EDGAR", async () => {
    const edgar = new EdgarClient(requireEnv("SEC_USER_AGENT"));
    expect(await edgar.sic(21344)).toBe(2080);
    expect(parseCompanyFacts(await edgar.companyFacts(21344)).find((y) => y.fiscal_year === 2024)!.net_income).toBe(10_631e6);
  });
  it("Tiingo", async () => {
    const { splits } = await new TiingoProvider(requireEnv("TIINGO_API_KEY"), 3600).history("AAPL", "2014-01-01");
    expect(splits).toEqual([{ date: "2014-06-09", factor: 7 }, { date: "2020-08-31", factor: 4 }]);
  });
});
