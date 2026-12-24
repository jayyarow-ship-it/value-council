import { describe, expect, it } from "vitest";
import { createHttp, HttpError } from "../src/lib/http.ts";
import { thinCloses } from "../src/prices/load.ts";
import { QuotaExceededError, UnknownTickerError } from "../src/prices/provider.ts";
import { cleanSplitFactor, parseTiingoCsv, TiingoProvider } from "../src/prices/tiingo.ts";
import { adjustForSplits, buildSnapshot, pickShares, splitFactorSince } from "../src/screens/snapshot.ts";
import { goodYear } from "./helpers.ts";

const replies = (...statuses: number[]) => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return new Response("date,close,adjClose,splitFactor\n2026-01-02,10.5,10.4,1.0\n", { status: statuses[Math.min(calls.length, statuses.length) - 1] });
  }) as typeof fetch;
  return { fetchFn, calls };
};

describe("http", () => {
  it("retries temporary failures", async () => {
    const { fetchFn, calls } = replies(503, 429, 200);
    await createHttp({ fetchFn, backoffMs: 1 })("https://example.com/a");
    expect(calls).toHaveLength(3);
  });
  it("gives up straight away on a permanent failure", async () => {
    const { fetchFn, calls } = replies(404);
    await expect(createHttp({ fetchFn, backoffMs: 1 })("https://example.com/a")).rejects.toBeInstanceOf(HttpError);
    expect(calls).toHaveLength(1);
  });
  it("stops after the retry limit", async () => {
    const { fetchFn, calls } = replies(500);
    await expect(createHttp({ fetchFn, backoffMs: 1, retries: 2 })("https://example.com/a")).rejects.toThrow("HTTP 500");
    expect(calls).toHaveLength(3);
  });
  it("spaces out concurrent requests", async () => {
    const starts: number[] = [];
    const get = createHttp({ minIntervalMs: 30, fetchFn: (async () => (starts.push(performance.now()), new Response(""))) as typeof fetch });
    await Promise.all([1, 2, 3].map(() => get("https://example.com")));
    expect(starts[2]! - starts[0]!).toBeGreaterThanOrEqual(55);
  });
});

describe("Tiingo", () => {
  it.each([
    [1, null], [7.000007000007001, 7], [4, 4], [1.5, 1.5], [1.25, 1.25], [0.1, 0.1], [0.0333333, 1 / 30],
    [1.281, null], // a spin-off
    [1.05, null], [0, null], [NaN, null],
  ])("split factor %d -> %s", (raw, clean) => {
    const result = cleanSplitFactor(raw);
    clean === null ? expect(result).toBeNull() : expect(result).toBeCloseTo(clean, 6);
  });
  it("parses closes and splits", () => {
    expect(parseTiingoCsv("date,close,adjClose,splitFactor\n2014-06-06,645.57,20.1,1.0\n2014-06-09,93.7,20.4,7.000007\n")).toEqual({
      closes: [{ date: "2014-06-06", close: 645.57 }, { date: "2014-06-09", close: 93.7 }],
      splits: [{ date: "2014-06-09", factor: 7 }],
      adjusted: [20.1, 20.4],
    });
  });
  it("rejects a response that isn't price data", () => expect(() => parseTiingoCsv("<html>Maintenance</html>")).toThrow("no date column"));
  it("recognises a plan limit sent with a 200 status", () => {
    const body = '{"detail": "You have run over your 500 symbol look up for this month. Please upgrade at https://api.tiingo.com/pricing to have your limits increased."}';
    expect(() => parseTiingoCsv(body)).toThrow(QuotaExceededError);
  });
  it("reports quota and unknown tickers distinctly, without retrying", async () => {
    const quota = replies(429);
    await expect(new TiingoProvider("k", 1e6, quota.fetchFn).history("KO", "2026-01-01")).rejects.toBeInstanceOf(QuotaExceededError);
    expect(quota.calls).toHaveLength(1);
    await expect(new TiingoProvider("k", 1e6, replies(404).fetchFn).history("NOPE", "2026-01-01")).rejects.toBeInstanceOf(UnknownTickerError);
  });
  it("keeps month-ends for old prices and every recent close", () => {
    const closes = ["2020-01-30", "2020-01-31", "2020-02-03", "2020-02-28", "2026-12-17", "2026-12-18"].map((date) => ({ date, close: 1 }));
    expect(thinCloses(closes, "2026-12-18").map((c) => c.date)).toEqual(["2020-01-31", "2020-02-28", "2026-12-17", "2026-12-18"]);
  });
});

describe("split adjustment", () => {
  const splits = [{ date: "2014-06-09", factor: 7 }, { date: "2020-08-31", factor: 4 }];
  it("applies only splits after the filing", () => {
    expect(splitFactorSince(splits, "2013-10-30", "2026-01-01")).toBe(28);
    expect(splitFactorSince(splits, "2014-10-27", "2026-01-01")).toBe(4);
    expect(splitFactorSince(splits, "2020-10-30", "2026-01-01")).toBe(1);
    expect(splitFactorSince(splits, "2013-10-30", "2019-01-01")).toBe(7); // the second hasn't happened yet
  });
  it("adjusts each figure by its own filing date", () => {
    const year = goodYear(0, {
      filed: "2013-10-30", eps_diluted: 28, shares_out: 1, shares_diluted: 1, dividends_per_share: null,
      per_share_filed: { eps_diluted: "2014-10-27", shares_diluted: "2020-10-30", shares_out: "2013-10-30" },
    });
    expect(adjustForSplits(year, splits, "2026-01-01")).toMatchObject({ eps_diluted: 7, shares_diluted: 1, shares_out: 28, dividends_per_share: null });
  });
  it("handles reverse splits", () => {
    const year = goodYear(0, { eps_diluted: 1, shares_diluted: 100 });
    expect(adjustForSplits(year, [{ date: "2026-06-01", factor: 0.1 }], "2026-07-01")).toMatchObject({ eps_diluted: 10, shares_diluted: 10 });
  });
});

describe("buildSnapshot", () => {
  const closes = [{ date: "2015-12-31", close: 400 }, { date: "2026-02-27", close: 100 }];
  it("puts old market caps on today's share basis", () => {
    const years = Array.from({ length: 11 }, (_, i) => goodYear(i));
    const s = buildSnapshot({ ticker: "T", years, closes, splits: [{ date: "2015-12-31", factor: 2 }, { date: "2020-01-02", factor: 4 }] })!;
    expect(s.marketCap).toBe(100 * 100e6);
    // 2015's figures were filed in early 2016, before the 4:1 split: 400M shares at $100.
    expect(s.years[10]!.shares_diluted).toBe(400e6);
    expect(s.marketCaps[10]).toBe(100 * 400e6);
  });
  it("stops at a gap in the record", () => {
    expect(buildSnapshot({ ticker: "T", years: [goodYear(0), goodYear(1), goodYear(4)], closes, splits: [] })!.years).toHaveLength(2);
  });
  it("returns null without prices or filings", () => {
    expect(buildSnapshot({ ticker: "T", years: [goodYear(0)], closes: [], splits: [] })).toBeNull();
    expect(buildSnapshot({ ticker: "T", years: [], closes, splits: [] })).toBeNull();
  });
  it("distrusts share counts that contradict EPS", () => {
    const y = goodYear(0); // implies 100M shares
    expect(pickShares([95e6, 100e6], y)).toBe(95e6);
    expect(pickShares([5e6, 100e6], y)).toBe(100e6); // one share class only
    expect(pickShares([100e3], y)).toBe(100e6); // filed in thousands
    expect(pickShares([95e6], undefined)).toBe(95e6);
  });
});
