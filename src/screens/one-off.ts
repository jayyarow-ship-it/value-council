import type { ScreenConfig } from "../../config/screens.ts";
import { series } from "./result.ts";
import type { Snapshot } from "./snapshot.ts";

/** Multiples of the best earlier year. Null when those years made no profit to compare with. */
export interface ProfitJump { eps: number; bestEps: number; epsTimes: number | null; marginTimes: number | null }

/**
 * A latest year so far above the recent ones that it may include a one-off
 * gain, which would flatter the P/E. Both EPS and net margin must jump: fast
 * growth lifts EPS, but a gain with no sales behind it lifts the margin too.
 * It's a prompt to look, not proof, so it changes no score.
 */
export function profitJump(s: Snapshot, config: ScreenConfig): ProfitJump | null {
  const { years, minTimes } = config.profitJump;
  const eps = series(s.years, "eps_diluted", years + 1);
  const income = series(s.years, "net_income", years + 1);
  const revenue = series(s.years, "revenue", years + 1);
  if (!eps || !income || !revenue || revenue.some((r) => r <= 0) || eps[0]! <= 0 || income[0]! <= 0) return null;
  const margins = income.map((v, i) => v / revenue[i]!);
  const bestEps = Math.max(...eps.slice(1));
  const bestMargin = Math.max(...margins.slice(1));
  const epsTimes = bestEps > 0 ? eps[0]! / bestEps : null;
  const marginTimes = bestMargin > 0 ? margins[0]! / bestMargin : null;
  if ((epsTimes ?? Infinity) < minTimes || (marginTimes ?? Infinity) < minTimes) return null;
  return { eps: eps[0]!, bestEps, epsTimes, marginTimes };
}

const dollars = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`;

export const describeJump = (j: ProfitJump, config: ScreenConfig) =>
  `latest EPS ${dollars(j.eps)}, best of the ${config.profitJump.years} years before ${dollars(j.bestEps)}`;
