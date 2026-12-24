import { Marked } from "marked";
import type { ScreenedCompany } from "../screens/load.ts";
import type { Filing } from "../filings/load.ts";
import { SECTIONS, type SectionId } from "../filings/sections.ts";
import type { MemoRecord } from "./analyze.ts";
import { scorecardConfig } from "../../config/scorecard.ts";
import { analystPlan, describePlan } from "../ideas/plan.ts";
import { priceConflict, type Answer, type Check } from "./answer.ts";

export const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** Memos quote filings and web pages, so nothing in them may act as HTML. */
const markdown = new Marked({
  renderer: {
    html: ({ text }) => escape(text),
    image: ({ text }) => escape(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      return isWeb(href) ? `<a href="${escape(href)}">${label}</a>` : label;
    },
  },
});

export const NAMES = { graham: "Graham", lynch: "Lynch", buffett: "Buffett" };
export const VERDICTS: Record<Answer["verdict"], string> = { BUY_ZONE: "Buy zone", WATCH: "Watch", PASS: "Pass" };
const MARKS = { ok: "✓", unsure: "?", bad: "✗" };
const REPEATABLE = { yes: "Yes", no: "No", unclear: "Unclear" };
/** "buy below $95.00, today's price is 26% above that" */
export function priceGap(below: number, price: number): string {
  const gap = Math.round((price / below - 1) * 100);
  return `buy below $${below.toFixed(2)}, today's price is ${gap === 0 ? "about there" : `${Math.abs(gap)}% ${gap > 0 ? "above" : "below"} that`}`;
}
export const FOOTER = "Idea generation, not investment advice.";

function memoHtml(m: MemoRecord): string {
  const name = NAMES[m.analyst];
  if (!m.answer) return `<section><h2>${name}</h2><p class="bad">No memo: ${escape(m.error ?? "unknown problem")}</p></section>`;
  const a = m.answer;
  // Turns [c1] and [c1, c2] into links to the source list.
  const cite = (html: string) =>
    html.replace(/\[(c\d+(?:\s*,\s*c\d+)*)\]/g, (_, ids: string) =>
      `[${ids.split(/\s*,\s*/).map((id) => `<a href="#${m.analyst}-${id}">${id}</a>`).join(", ")}]`);
  const text = (s: string) => cite(escape(s));
  const source = (c: Answer["claims"][number]) => {
    const checks = m.checks.filter((k) => k.claim === c.id);
    const notes = checks.map((k) => `<span class="${k.status}">${MARKS[k.status]} ${escape(k.note)}</span>`).join("<br>");
    const link = c.source === "news" && isWeb(c.reference) ? ` <a href="${escape(c.reference)}">link</a>` : "";
    return `<li id="${m.analyst}-${escape(c.id)}"><b>${escape(c.id)}</b> ${escape(c.statement)}` +
      `${c.quote ? `<blockquote>${escape(c.quote)}</blockquote>` : "<br>"}${notes}${link}</li>`;
  };
  const other = m.checks.filter((k) => k.status !== "ok" && !a.claims.some((c) => c.id === k.claim));
  const conflict = priceConflict(a, m.buy_below, m.price);
  const price = m.buy_below === null
    ? `<b>No buy-below price.</b> ${text(a.max_pe_reason)}`
    : `<b>B${priceGap(m.buy_below, m.price).slice(1)}.</b> That is ${a.max_pe} times normal earnings. ${text(a.max_pe_reason)}`;
  const exit = a.verdict === "PASS" ? "" : `<p><b>If you bought at $${m.price.toFixed(2)}:</b> ${escape(describePlan(analystPlan(m.analyst, a, m.price, scorecardConfig), m.price))}.</p>
<ul><li><b>Bad case:</b> ${text(a.bad_case.reason)}</li><li><b>Good case:</b> ${text(a.good_case.reason)}</li><li><b>Proved wrong if:</b> ${text(a.wrong_if)}</li></ul>`;
  return `<section id="${m.analyst}">
<h2>${name}: ${VERDICTS[a.verdict]} <small>conviction ${a.conviction} of 5</small></h2>
<p>${text(a.thesis)}</p>
<p>${price}</p>
${conflict ? `<p class="bad">${escape(conflict)}.</p>` : ""}
${exit}
${a.waiting_for === "question" && a.open_question ? `<p><b>Waiting for an answer:</b> ${text(a.open_question)}</p>` : ""}
<p><b>Is the latest year's profit repeatable? ${REPEATABLE[a.earnings_quality.latest_year_repeatable]}.</b> ${text(a.earnings_quality.explanation)}</p>
${m.normal_pe === null ? "" : `<p><b>P/E on normal earnings: ${m.normal_pe.toFixed(1)}.</b> This uses $${a.earnings_quality.normal_eps!.toFixed(2)} a share, the figure this analyst considers ordinary ${text(`[${a.earnings_quality.normal_eps_claim}]`)}.</p>`}
${cite(markdown.parse(a.memo_md) as string)}
<h3>Key risks</h3><ul>${a.key_risks.map((r) => `<li>${text(r)}</li>`).join("")}</ul>
<h3>What would change this view</h3><p>${text(a.what_would_change_my_mind)}</p>
<h3>Sources</h3>
<p>${sourceSummary(m).replace("sources: ", "")}. A tick means the source exists, not that it proves the point.</p>
<ul class="sources">${a.claims.map(source).join("")}${other.map((k) => `<li class="bad">✗ ${escape(k.claim)}: ${escape(k.note)}</li>`).join("")}</ul>
</section>`;
}

export const sourceSummary = (m: MemoRecord) => {
  const count = (status: Check["status"]) => m.checks.filter((c) => c.status === status).length;
  return `sources: ${count("ok")} ✓, ${count("unsure")} undated, ${count("bad")} ✗`;
};

export const page = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(title)}</title>
<style>
:root { color-scheme: light dark }
body { font: 17px/1.6 Georgia, serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem }
section { border-top: 1px solid #8886; margin-top: 2.5rem }
h2 small { font-weight: normal; font-size: .65em }
blockquote { margin: .3rem 0; padding-left: .8rem; border-left: 3px solid #8886 }
.scroll { overflow-x: auto } table { border-collapse: collapse; width: 100%; font: 14px/1.5 system-ui, sans-serif }
th, td { text-align: left; padding: .35rem .6rem .35rem 0; border-bottom: 1px solid #8884; white-space: nowrap }
.sources { font: 14px/1.5 system-ui, sans-serif; padding-left: 0; list-style: none; overflow-wrap: anywhere } .sources li { margin-bottom: .9rem }
td.ok a { color: inherit }
.ok { color: light-dark(#1a6b35, #7fd39b) } .unsure { color: light-dark(#7a5200, #e6bf6a) } .bad { color: light-dark(#a32020, #ff9d94) }
</style></head><body>
${body}
<footer><p><i>${FOOTER}</i></p></footer>
</body></html>
`;

export function reportHtml(stock: ScreenedCompany, filing: Filing, missing: SectionId[], memos: MemoRecord[], asOf: string): string {
  const { company, snapshot } = stock;
  return page(`${company.ticker} memos, ${asOf}`, `<h1>${escape(company.name)} (${escape(company.ticker)})</h1>
<p>${asOf}. Price $${snapshot.price.toFixed(2)} on ${snapshot.priceDate}. <a href="${escape(filing.url)}">10-K for the year ended ${filing.period_end}</a>.</p>
${missing.length ? `<p class="bad">Not read: ${missing.map((id) => `Item ${id}, ${escape(SECTIONS[id])}`).join("; ")}.</p>` : ""}
${memos.map(memoHtml).join("\n")}`);
}
