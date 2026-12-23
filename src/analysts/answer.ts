import { z } from "zod";
import { daysBetween } from "../lib/dates.ts";
import { SECTIONS, type SectionId, type Sections } from "../filings/sections.ts";
import type { FactSheet } from "./facts.ts";

const claim = z.object({
  id: z.string().describe("c1, c2, c3 and so on"),
  statement: z.string().describe("The claim, in one sentence"),
  source: z.enum(["item_1", "item_1a", "item_7", "data", "news"]),
  quote: z.string().describe("For a filing source: 8 to 40 consecutive words copied exactly from that item. Otherwise empty"),
  reference: z.string().describe("For data: the id in square brackets on the fact sheet, without the brackets. For news: the full URL from your search results. For a filing: empty"),
});

export const answerSchema = z.object({
  verdict: z.enum(["BUY_ZONE", "WATCH", "PASS"]),
  conviction: z.literal([1, 2, 3, 4, 5]).describe("Confidence in the verdict, 5 is highest"),
  thesis: z.string().describe("Two or three sentences"),
  earnings_quality: z.object({
    latest_year_repeatable: z.enum(["yes", "no", "unclear"]),
    explanation: z.string().describe("What in the filing shows whether the latest year's profit can be expected again, with claim ids"),
  }),
  key_risks: z.array(z.string()),
  what_would_change_my_mind: z.string(),
  claims: z.array(claim).describe("Every factual claim the memo relies on"),
  memo_md: z.string().describe("The memo, 400 to 700 words of Markdown. Mark each factual claim with its id in square brackets, such as [c3]"),
});
export type Answer = z.infer<typeof answerSchema>;
export type Claim = Answer["claims"][number];

export interface Check { claim: string; ok: boolean; note: string }
export interface NewsResult { url: string; title: string; page_age: string | null }

/** Filings mix curly and straight punctuation, and table cells add stray spaces. Neither changes the words. */
export const normalize = (text: string) =>
  text.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, "").toLowerCase();

const SOURCE_SECTION = { item_1: "1", item_1a: "1A", item_7: "7" } as const satisfies Record<string, SectionId>;
const MIN_QUOTE_WORDS = 5;

/**
 * Checks that every source exists. It can't tell whether a source really
 * supports the claim; that's left to the reader, who sees them side by side.
 */
export function checkSources(
  answer: Answer,
  context: { sections: Sections; facts: FactSheet["facts"]; news: NewsResult[]; asOf: string; maxNewsAgeDays: number },
): Check[] {
  const text = Object.fromEntries(Object.entries(context.sections).map(([id, t]) => [id, normalize(t)]));
  const check = (c: Claim): Omit<Check, "claim"> => {
    if (c.source === "data") {
      const fact = context.facts.get(c.reference);
      return fact ? { ok: true, note: `${fact.label}: ${fact.value}` } : { ok: false, note: `"${c.reference}" is not on the fact sheet` };
    }
    if (c.source === "news") {
      const found = context.news.find((n) => n.url === c.reference);
      if (!found) return { ok: false, note: "This link was not in the search results" };
      const time = found.page_age ? Date.parse(found.page_age) : NaN;
      if (Number.isNaN(time)) return { ok: false, note: `${found.title}. The date couldn't be confirmed` };
      const date = new Date(time).toISOString().slice(0, 10);
      const old = daysBetween(date, context.asOf) > context.maxNewsAgeDays;
      return { ok: !old, note: `${found.title}, ${date}${old ? `. Older than ${context.maxNewsAgeDays} days` : ""}` };
    }
    const section = SOURCE_SECTION[c.source];
    if (c.quote.trim().split(/\s+/).length < MIN_QUOTE_WORDS) return { ok: false, note: "The quote is missing or too short to check" };
    const quote = normalize(c.quote.trim().replace(/^["“]|["”]$/g, ""));
    if (text[section]?.includes(quote)) return { ok: true, note: `Found in Item ${section}, ${SECTIONS[section]}` };
    const elsewhere = Object.keys(text).find((id) => text[id]!.includes(quote));
    return elsewhere
      ? { ok: true, note: `Found in Item ${elsewhere}, not Item ${section} as cited` }
      : { ok: false, note: "This quote is not in the 10-K sections" };
  };

  const checks = answer.claims.map((c) => ({ claim: c.id, ...check(c) }));
  const ids = new Set(answer.claims.map((c) => c.id));
  const prose = [answer.memo_md, answer.thesis, answer.earnings_quality.explanation, answer.what_would_change_my_mind, ...answer.key_risks].join("\n");
  const cited = new Set([...prose.matchAll(/\[(c\d+(?:\s*,\s*c\d+)*)\]/g)].flatMap((m) => m[1]!.split(/\s*,\s*/)));
  for (const id of cited) if (!ids.has(id)) checks.push({ claim: id, ok: false, note: "Cited in the memo, but no source was given" });
  if (!cited.size) checks.push({ claim: "memo", ok: false, note: "The memo cites no sources" });
  return checks;
}
