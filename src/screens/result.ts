import type { FundamentalYear, Metric } from "../types.ts";
import type { ScreenConfig } from "../../config/screens.ts";

/**
 * not_evaluated: the data is missing, so the stock can't earn a full pass.
 * not_applicable: the test doesn't fit this company (e.g. no inventory) and is ignored.
 */
export type Status = "pass" | "fail" | "not_evaluated" | "not_applicable";

export interface TestResult {
  id: string;
  name: string;
  status: Status;
  /** 0-1, for scoring. */
  credit: number;
  bonus: boolean;
  metrics: Record<string, number | null>;
  note?: string;
}
export type ScreenName = "graham" | "netnet" | "lynch" | "buffett";
export interface ScreenResult {
  screen: ScreenName;
  passed: boolean;
  score: number;
  tests: TestResult[];
  tags?: Record<string, string>;
}

type Metrics = Record<string, number | null>;
export interface Outcome { status: Status; credit: number; metrics: Metrics; note?: string }

export const pass = (metrics: Metrics = {}, note?: string): Outcome => ({ status: "pass", credit: 1, metrics, note });
export const fail = (credit: number, metrics: Metrics = {}, note?: string): Outcome => ({ status: "fail", credit, metrics, note });
export const missing = (note: string, metrics: Metrics = {}): Outcome => ({ status: "not_evaluated", credit: 0, metrics, note });
export const notApplicable = (note: string): Outcome => ({ status: "not_applicable", credit: 0, metrics: {}, note });

export const verdict = (ok: boolean, credit: number, metrics: Metrics, note?: string) =>
  ok ? pass(metrics, note) : fail(credit, metrics, note);

/** Partial credit for a miss: 1 at the threshold, 0 once it is `range` away (relative). */
export const creditAtLeast = (value: number, threshold: number, range: number) =>
  clamp(1 - (threshold - value) / (threshold * range));
export const creditAtMost = (value: number, threshold: number, range: number) =>
  clamp(1 - (value - threshold) / (threshold * range));
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export const test = (id: string, name: string, outcome: Outcome, bonus = false): TestResult => ({ id, name, bonus, ...outcome });

export function summarize(screen: ScreenName, tests: TestResult[], config: ScreenConfig, tags?: Record<string, string>): ScreenResult {
  const core = tests.filter((t) => !t.bonus && t.status !== "not_applicable");
  const base = core.length ? (100 * core.reduce((sum, t) => sum + t.credit, 0)) / core.length : 0;
  const bonus = config.scoring.bonusPoints * tests.filter((t) => t.bonus && t.status === "pass").length;
  const passed = core.length > 0 && core.every((t) => t.status === "pass");
  return {
    screen,
    passed,
    // Only a full pass scores 100, however many bonus points a near miss collects.
    score: Math.round(Math.min(passed ? 100 : 99.9, base + bonus) * 10) / 10,
    tests,
    ...(tags && { tags }),
  };
}

/** The first `n` values of a metric (newest first), or null if any is missing. */
export function series(years: FundamentalYear[], metric: Metric, n: number, from = 0): number[] | null {
  const values = years.slice(from, from + n).map((y) => y[metric]);
  return values.length === n && values.every((v) => v !== null) ? (values as number[]) : null;
}
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const stdDev = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
export const totalDebt = (y: FundamentalYear) => (y.lt_debt === null ? null : y.lt_debt + (y.st_debt ?? 0));
export const dividendsPaid = (y: FundamentalYear) =>
  y.dividends_paid ?? (y.dividends_per_share !== null && y.shares_diluted !== null ? y.dividends_per_share * y.shares_diluted : null);
export const dividendPerShare = (y: FundamentalYear) =>
  y.dividends_per_share ?? (y.dividends_paid !== null && y.shares_diluted ? y.dividends_paid / y.shares_diluted : null);
