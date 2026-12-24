import type { ScorecardConfig } from "../../config/scorecard.ts";
import { addMonths, daysBetween } from "../lib/dates.ts";
import type { NewIdea } from "./plan.ts";

export interface Idea extends NewIdea { idea_id: string; created: string }
export interface TrackedPrice { date: string; close: number; adj_close: number; split: number }

export type ExitReason = "downside" | "upside" | "time";
export interface Outcome { date: string; price: number; reason: ExitReason | null; result: number; benchmark: number | null }
export interface Evaluation {
  status: "waiting" | "open" | "closed";
  entry: { date: string; price: number } | null;
  /** Following the exit plan, up to the exit or the latest price. */
  planned: Outcome | null;
  /** The same plan without the downside line, to see whether the line helped. */
  withoutStop: Outcome | null;
  /** The furthest it fell below the entry price while held, as a fraction. */
  worst: number;
  /** Simply holding for this many months, whatever the exit plan says. */
  horizons: { months: number; result: number; benchmark: number | null }[];
  levels: { downside: number; upside: number | null; ends: string | null } | null;
  stale: boolean;
}

const EMPTY: Evaluation = { status: "waiting", entry: null, planned: null, withoutStop: null, worst: 0, horizons: [], levels: null, stale: false };

/**
 * Scores one idea from closing prices. The entry is the first close after the
 * idea was logged, so nothing already in the price counts. Exits happen at the
 * close on the day a line is crossed, which can be well past the line. Results
 * include dividends but not taxes or trading costs. A short's result ignores
 * borrowing costs.
 */
export function evaluate(idea: Idea, prices: TrackedPrice[], benchmark: TrackedPrice[], config: ScorecardConfig, asOf: string): Evaluation {
  const start = prices.findIndex((p) => p.date > idea.opened);
  if (start < 0) return EMPTY;
  const sign = idea.short ? -1 : 1;
  // Lines are in the shares of the day the idea opened, so undo any later split.
  let factor = 1;
  const held = prices.slice(start).map((p) => ({ ...p, price: p.close * (factor *= p.split) }));
  const first = held[0]!;
  const downside = idea.downside ?? first.price * (1 - sign * idea.stop_pct);
  const upside = idea.upside ?? (idea.gain_target === null ? null : first.price * (1 + sign * idea.gain_target));
  const ends = idea.hold_months === null ? null : addMonths(first.date, idea.hold_months);

  const benchmarkAt = (date: string) => benchmark.findLast((p) => p.date <= date && daysBetween(p.date, date) <= 7)?.adj_close ?? null;
  const base = benchmarkAt(first.date);
  const benchmarkSince = (date: string) => {
    const now = benchmarkAt(date);
    return base === null || now === null ? null : now / base - 1;
  };
  const resultAt = (p: TrackedPrice) => sign * (p.adj_close / first.adj_close - 1);

  const follow = (useStop: boolean): { outcome: Outcome; last: number } => {
    const crossed = (p: (typeof held)[number]): ExitReason | null =>
      useStop && sign * (p.price - downside) <= 0 ? "downside"
      : upside !== null && sign * (p.price - upside) >= 0 ? "upside"
      : ends !== null && p.date >= ends ? "time" : null;
    let last = held.findIndex((p, i) => i > 0 && crossed(p));
    const reason = last < 0 ? null : crossed(held[last]!);
    if (last < 0) last = held.length - 1;
    const p = held[last]!;
    return { outcome: { date: p.date, price: p.price, reason, result: resultAt(p), benchmark: benchmarkSince(p.date) }, last };
  };
  const { outcome: planned, last } = follow(true);

  const horizons = config.horizons.flatMap((months) => {
    const end = held.find((p) => p.date >= addMonths(first.date, months));
    return end ? [{ months, result: resultAt(end), benchmark: benchmarkSince(end.date) }] : [];
  });
  return {
    status: planned.reason ? "closed" : "open",
    entry: { date: first.date, price: first.price },
    planned, withoutStop: follow(false).outcome,
    worst: Math.min(...held.slice(0, last + 1).map(resultAt)),
    horizons, levels: { downside, upside, ends },
    stale: !planned.reason && daysBetween(held.at(-1)!.date, asOf) > 10,
  };
}

export interface Scored { idea: Idea; score: Evaluation }
export interface SourceSummary {
  source: string;
  ideas: number;
  waiting: number;
  open: number;
  closed: number;
  /** Averages count every idea equally. "Edge" is the result minus the benchmark's over the same days. */
  result: number | null;
  edge: number | null;
  beat: number | null;
  worst: number | null;
  edgeWithoutStop: number | null;
  horizons: { months: number; ideas: number; edge: number }[];
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const edges = (outcomes: ({ result: number; benchmark: number | null } | null)[]) =>
  outcomes.flatMap((o) => (o && o.benchmark !== null ? [o.result - o.benchmark] : []));

/** Calls logged after the fact are easy to cherry-pick, so they are scored apart. */
export const sourceOf = (idea: Idea) => (daysBetween(idea.opened, idea.created) > 3 ? `${idea.source} (past calls)` : idea.source);

export function summarize(scored: Scored[], config: ScorecardConfig): SourceSummary[] {
  return [...new Set(scored.map((s) => sourceOf(s.idea)))].sort().map((source) => {
    const scores = scored.filter((s) => sourceOf(s.idea) === source).map((s) => s.score);
    const started = scores.filter((s) => s.planned);
    const edge = edges(started.map((s) => s.planned));
    const count = (status: Evaluation["status"]) => scores.filter((s) => s.status === status).length;
    return {
      source, ideas: scores.length, waiting: count("waiting"), open: count("open"), closed: count("closed"),
      result: mean(started.map((s) => s.planned!.result)), edge: mean(edge), beat: mean(edge.map((e) => (e > 0 ? 1 : 0))),
      worst: started.length ? Math.min(...started.map((s) => s.worst)) : null,
      edgeWithoutStop: mean(edges(started.map((s) => s.withoutStop))),
      horizons: config.horizons.flatMap((months) => {
        const own = edges(started.map((s) => s.horizons.find((h) => h.months === months) ?? null));
        return own.length ? [{ months, ideas: own.length, edge: mean(own)! }] : [];
      }),
    };
  });
}
