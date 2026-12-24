import { escape, NAMES, page, VERDICTS } from "../analysts/report.ts";
import { chairPick, mapReferences, type CouncilRecord, type StockBrief } from "./chair.ts";
import { scorecardConfig } from "../../config/scorecard.ts";
import { analystPlan, chairPlan, describePlan } from "../ideas/plan.ts";
import type { Ranked, Vote } from "./rank.ts";

const HOLDS = { yes: "looks sound", no: "looks weak", unclear: "can't tell" };

export const voteCell = ({ memo, buyBelow }: Vote) =>
  !memo?.answer ? "no memo" : `${VERDICTS[memo.answer.verdict]}${buyBelow === null ? "" : `, $${buyBelow.toFixed(2)}`}`;

/** `folders` gives the folder of each run whose memo pages are on this computer, relative to this page. */
export function councilHtml(ranked: Ranked[], council: CouncilRecord, folders: Map<string, string>, asOf: string): string {
  const pageOf = (vote?: Vote) => {
    const folder = vote?.memo && folders.get(vote.memo.run_id);
    return folder ? `${escape(folder)}/${escape(vote.memo!.ticker)}.html` : null;
  };
  const text = (s: string, r?: Ranked) => mapReferences(escape(s), (refs) =>
    `<small>[${refs.map(({ analyst, claim }) => {
      const label = `${NAMES[analyst]} ${claim}`;
      const memoPage = pageOf(r?.votes.find((v) => v.analyst === analyst));
      return memoPage ? `<a href="${memoPage}#${analyst}-${claim}">${label}</a>` : label;
    }).join(", ")}]</small>`);
  const warning = (ticker: string) => {
    const problems = council.problems[ticker];
    return problems ? `<p class="bad">Check this one: ${escape(problems.join("; "))}.</p>` : "";
  };
  const brief = (b: StockBrief) => {
    const place = ranked.findIndex((r) => r.ticker === b.ticker);
    const r = ranked[place]!;
    return `<section>
<h2>${place + 1}. ${escape(r.name)} <small>${escape(r.ticker)}, $${r.price.toFixed(2)}</small></h2>
<p><b>${text(b.headline, r)}</b></p>
${warning(r.ticker)}
<p>${text(b.summary, r)}</p>
<p><b>Where they clash:</b> ${text(b.disagreement, r)}</p>
<p><b>What it rests on (${HOLDS[b.assumption_holds]}):</b> ${text(b.key_assumption, r)}</p>
<p><b>Next step:</b> ${text(b.next_step, r)}</p>
${plans(r)}
</section>`;
  };
  const plans = (r: Ranked) => {
    const met = r.votes.filter((v) => v.drop === 0);
    return met.length === 0 ? "" : `<p><b>Exit plan from $${r.price.toFixed(2)}:</b></p><ul>${met.map(({ analyst, memo }) =>
      `<li>${NAMES[analyst]}: ${escape(describePlan(analystPlan(analyst, memo!.answer!, r.price, scorecardConfig), r.price))}</li>`).join("")}</ul>`;
  };
  const picked = chairPick(council.answer, ranked);
  const cell = (v: Vote) => {
    const memoPage = pageOf(v);
    return memoPage ? `<a href="${memoPage}#${v.analyst}">${voteCell(v)}</a>` : voteCell(v);
  };
  const dates = [...new Set(ranked.map((r) => r.priceDate))].sort();
  return page(`Value Council, ${asOf}`, `<h1>Value Council</h1>
<p>${asOf}. Prices from ${dates.join(" and ")}.</p>
${council.answer ? `<p>${text(council.answer.overview)}</p>${warning("")}` : `<p class="bad">No brief: ${escape(council.error ?? "unknown problem")}</p>`}
${council.answer ? `<p><b>The chair's pick: ${picked ? `${escape(picked.name)}, ${escape(describePlan(chairPlan(picked, scorecardConfig), picked.price))}` : "nothing at today's prices"}.</b></p>` : ""}
<div class="scroll"><table>
<tr><th></th><th>Stock</th><th>Today</th>${ranked[0]!.votes.map((v) => `<th>${NAMES[v.analyst]}</th>`).join("")}</tr>
${ranked.map((r, i) => `<tr><td>${i + 1}</td><td>${escape(r.ticker)}</td><td>$${r.price.toFixed(2)}</td>${r.votes.map((v) => `<td${v.drop === 0 ? ' class="ok"' : ""}>${cell(v)}</td>`).join("")}</tr>`).join("\n")}
</table></div>
<p><small>Each price is the most that analyst would pay; click it for the memo. Memos can be up to a few weeks old, but the prices under Today are the latest loaded. Green means today's price is already within it. The order comes from code: first how many analysts' limits are met, then how far away the others are. Watch in green means the price is low enough, but the analyst has an open question or wrote before the price fell.</small></p>
${council.answer?.stocks.map(brief).join("\n") ?? ""}`);
}
