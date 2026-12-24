import { escape, NAMES, page, VERDICTS } from "../analysts/report.ts";
import { mapReferences, type CouncilRecord, type StockBrief } from "./chair.ts";
import type { Ranked, Vote } from "./rank.ts";

const HOLDS = { yes: "looks sound", no: "looks weak", unclear: "can't tell" };

export const voteCell = ({ memo, buyBelow }: Vote) =>
  !memo?.answer ? "no memo" : `${VERDICTS[memo.answer.verdict]}${buyBelow === null ? "" : `, $${buyBelow.toFixed(2)}`}`;

/** `linked` holds the tickers that have a memo page in the same folder. */
export function councilHtml(ranked: Ranked[], council: CouncilRecord, linked: Set<string>, asOf: string): string {
  const text = (s: string, ticker?: string) => mapReferences(escape(s), (refs) =>
    `<small>[${refs.map(({ analyst, claim }) => {
      const label = `${NAMES[analyst]} ${claim}`;
      return ticker && linked.has(ticker) ? `<a href="${escape(ticker)}.html#${analyst}-${claim}">${label}</a>` : label;
    }).join(", ")}]</small>`);
  const link = (ticker: string) => (linked.has(ticker) ? `<a href="${escape(ticker)}.html">${escape(ticker)}</a>` : escape(ticker));
  const warning = (ticker: string) => {
    const problems = council.problems[ticker];
    return problems ? `<p class="bad">Check this one: ${escape(problems.join("; "))}.</p>` : "";
  };
  const brief = (b: StockBrief) => {
    const place = ranked.findIndex((r) => r.ticker === b.ticker);
    const r = ranked[place]!;
    return `<section>
<h2>${place + 1}. ${escape(r.name)} <small>${link(r.ticker)}, $${r.price.toFixed(2)}</small></h2>
<p><b>${text(b.headline, r.ticker)}</b></p>
${warning(r.ticker)}
<p>${text(b.summary, r.ticker)}</p>
<p><b>Where they clash:</b> ${text(b.disagreement, r.ticker)}</p>
<p><b>What it rests on (${HOLDS[b.assumption_holds]}):</b> ${text(b.key_assumption, r.ticker)}</p>
<p><b>Next step:</b> ${text(b.next_step, r.ticker)}</p>
</section>`;
  };
  const dates = [...new Set(ranked.map((r) => r.priceDate))].sort();
  return page(`Value Council, ${asOf}`, `<h1>Value Council</h1>
<p>${asOf}. Prices from ${dates.join(" and ")}.</p>
${council.answer ? `<p>${text(council.answer.overview)}</p>${warning("")}` : `<p class="bad">No brief: ${escape(council.error ?? "unknown problem")}</p>`}
<div class="scroll"><table>
<tr><th></th><th>Stock</th><th>Today</th>${ranked[0]!.votes.map((v) => `<th>${NAMES[v.analyst]}</th>`).join("")}</tr>
${ranked.map((r, i) => `<tr><td>${i + 1}</td><td>${link(r.ticker)}</td><td>$${r.price.toFixed(2)}</td>${r.votes.map((v) => `<td${v.drop === 0 ? ' class="ok"' : ""}>${voteCell(v)}</td>`).join("")}</tr>`).join("\n")}
</table></div>
<p><small>Each price is the most that analyst would pay. Green means today's price is already within it. The order comes from code: first how many analysts' limits are met, then how far away the others are. Watch in green means the price is fine but the analyst has an open question.</small></p>
${council.answer?.stocks.map(brief).join("\n") ?? ""}`);
}
