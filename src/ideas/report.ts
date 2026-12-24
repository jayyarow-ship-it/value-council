import type { ScorecardConfig } from "../../config/scorecard.ts";
import { escape, page } from "../analysts/report.ts";
import { sourceOf, summarize, type Scored } from "./evaluate.ts";

export const percent = (v: number | null) => (v === null ? "" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%`);
const dollars = (v: number | null | undefined) => (v == null ? "" : `$${v.toFixed(2)}`);
const STATUS = { waiting: "waiting for a price", open: "open", downside: "hit loss line", upside: "hit target", time: "time ran out" };

const edge = (o: { result: number; benchmark: number | null } | null) => (o && o.benchmark !== null ? o.result - o.benchmark : null);
export const statusOf = ({ score }: Scored) => STATUS[score.planned?.reason ?? score.status as "waiting" | "open"] + (score.stale ? ", no recent price" : "");

export function summaryRows(scored: Scored[], config: ScorecardConfig) {
  return summarize(scored, config).map((s) => ({
    Source: s.source, Ideas: s.ideas, Waiting: s.waiting, Open: s.open, Closed: s.closed, "Average result": percent(s.result), [`Against ${config.benchmark}`]: percent(s.edge),
    [`Beat ${config.benchmark}`]: s.beat === null ? "" : `${Math.round(s.beat * 100)}%`, "Worst drop": percent(s.worst), "Without loss lines": percent(s.edgeWithoutStop),
  }));
}

export function ideaRows(scored: Scored[], config: ScorecardConfig) {
  return scored.map((s) => ({
    Id: s.idea.idea_id.slice(0, 8), Source: sourceOf(s.idea), Stock: `${s.idea.ticker}${s.idea.short ? " (short)" : ""}`, Logged: s.idea.opened,
    Entry: dollars(s.score.entry?.price), "Now or exit": dollars(s.score.planned?.price), "Loss line": dollars(s.score.levels?.downside ?? s.idea.downside),
    Target: dollars(s.score.levels?.upside ?? s.idea.upside), Result: percent(s.score.planned?.result ?? null), [`Against ${config.benchmark}`]: percent(edge(s.score.planned)), Status: statusOf(s),
  }));
}

export const caution = (scored: Scored[], config: ScorecardConfig) =>
  summarize(scored, config).some((s) => s.ideas >= config.minIdeas && s.horizons.some((h) => h.months >= 6 && h.ideas >= config.minIdeas))
    ? "Even now, a good record can be luck. Look at how it got there."
    : `Too early to judge anyone: that takes at least ${config.minIdeas} ideas from a source, each held for 6 months or more.`;

const table = (rows: Record<string, string | number>[]) => (rows.length ? `<div class="scroll"><table>
<tr>${Object.keys(rows[0]!).map((k) => `<th>${escape(k)}</th>`).join("")}</tr>
${rows.map((r) => `<tr>${Object.values(r).map((v) => `<td>${escape(String(v))}</td>`).join("")}</tr>`).join("\n")}
</table></div>` : "<p>No ideas yet.</p>");

export function scorecardHtml(scored: Scored[], config: ScorecardConfig, asOf: string): string {
  const horizons = summarize(scored, config).flatMap((s) => s.horizons.map((h) => ({ Source: s.source, Held: `${h.months} month${h.months === 1 ? "" : "s"}`, Ideas: h.ideas, [`Against ${config.benchmark}`]: percent(h.edge) })));
  return page(`Scorecard, ${asOf}`, `<h1>Scorecard</h1>
<p>${asOf}. ${caution(scored, config)}</p>
<h2>By source</h2>
${table(summaryRows(scored, config))}
${horizons.length ? `<h2>If you had simply held</h2>\n${table(horizons)}` : ""}
<h2>Every idea</h2>
${table(ideaRows(scored, config))}
<p><small>Paper results only. Each idea enters at the first close after it was logged and leaves at the close on the day it crosses its loss line or target, or its time runs out. Results include dividends but not taxes, trading costs or the cost of borrowing for a short. ${escape(config.benchmark)} is an S&amp;P 500 fund held over the same days. Past calls were logged after the fact, so they only mean something if every call from the period was included.</small></p>`);
}
