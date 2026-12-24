import type { ScorecardConfig } from "../../config/scorecard.ts";
import type { Answer } from "../analysts/answer.ts";
import type { AnalystName } from "../analysts/prompts.ts";
import type { Ranked, Vote } from "../council/rank.ts";

/** Decided before the idea is opened, and never changed after. */
export interface ExitPlan {
  downside: number | null;
  upside: number | null;
  stop_pct: number;
  gain_target: number | null;
  hold_months: number | null;
}
export interface NewIdea extends ExitPlan {
  source: string;
  ticker: string;
  short: boolean;
  opened: string;
  thesis: string;
  wrong_if: string | null;
  memo_id: string | null;
  council_id: string | null;
}

/** Older memos have no cases, and a model can give a case that makes no money. */
export function casePrice(c: Answer["bad_case"] | undefined): number | null {
  return c && c.eps !== null && c.pe !== null && c.eps > 0 && c.pe > 0 ? c.eps * c.pe : null;
}
const below = (level: number | null, price: number) => (level !== null && level < price ? level : null);
const above = (level: number | null, price: number) => (level !== null && level > price ? level : null);

function plan(rule: ScorecardConfig["exits"][keyof ScorecardConfig["exits"]], bad: number | null, good: number | null, price: number, config: ScorecardConfig): ExitPlan {
  return {
    downside: below(bad, price), upside: rule.goodCase ? above(good, price) : null,
    stop_pct: config.defaultStop, gain_target: rule.gain, hold_months: rule.months,
  };
}

export const analystPlan = (analyst: AnalystName, answer: Answer, price: number, config: ScorecardConfig) =>
  plan(config.exits[analyst], casePrice(answer.bad_case), casePrice(answer.good_case), price, config);

const median = (values: number[]) => {
  const v = values.toSorted((a, b) => a - b);
  return v.length ? (v[Math.floor((v.length - 1) / 2)]! + v[Math.ceil((v.length - 1) / 2)]!) / 2 : null;
};
/** The chair doesn't invent levels: it gets the middle of the analysts' cases. */
export function chairPlan(r: Ranked, config: ScorecardConfig): ExitPlan {
  const cases = (which: "bad_case" | "good_case") => median(r.votes.flatMap((v) => casePrice(v.memo?.answer?.[which]) ?? []));
  return plan(config.exits.chair, cases("bad_case"), cases("good_case"), r.price, config);
}

/** The price is within the analyst's limit and nothing else is holding it back. */
const wants = (v: Vote) => v.drop === 0 && v.memo?.answer?.waiting_for !== "question";

export function analystIdeas(ranked: Ranked[], opened: string, config: ScorecardConfig): NewIdea[] {
  return ranked.flatMap((r) => r.votes.filter(wants).map(({ analyst, memo }): NewIdea => ({
    source: analyst, ticker: r.ticker, short: false, opened, thesis: memo!.answer!.thesis, wrong_if: memo!.answer!.wrong_if ?? null,
    ...analystPlan(analyst, memo!.answer!, r.price, config), memo_id: memo!.memo_id, council_id: null,
  })));
}

const dollars = (v: number) => `$${v.toFixed(2)}`;
const change = (level: number, price: number) => `${level >= price ? "+" : "-"}${Math.round(Math.abs(level / price - 1) * 100)}%`;
const months = (n: number | null) => (n === null ? "no time limit" : n % 12 ? `out after ${n} months` : `out after ${n / 12} ${n === 12 ? "year" : "years"}`);

/** "loss line $40.00 (-17%), target $54.18 (+13%), out after 2 years" */
export function describePlan(p: ExitPlan, price: number, short = false): string {
  const sign = short ? -1 : 1;
  const down = p.downside ?? price * (1 - sign * p.stop_pct);
  const up = p.upside ?? (p.gain_target === null ? null : price * (1 + sign * p.gain_target));
  return [
    `loss line ${dollars(down)} (${change(down, price)}${p.downside === null ? ", the standard line" : ""})`,
    up === null ? "no price target" : `target ${dollars(up)} (${change(up, price)})`,
    months(p.hold_months),
  ].join(", ");
}
