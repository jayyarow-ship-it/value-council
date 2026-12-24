import { z } from "zod";
import { daysBetween } from "../lib/dates.ts";
import { SECTIONS, type SectionId, type Sections } from "../filings/sections.ts";
import { newsDate } from "./dates.ts";
import type { FactSheet } from "./facts.ts";

const claim = z.object({
  id: z.string().describe("c1, c2, c3 and so on"),
  statement: z.string().describe("The claim, in one sentence"),
  source: z.enum(["item_1", "item_1a", "item_7", "data", "news"]),
  quote: z.string().describe("For a filing source: 8 to 40 consecutive words copied exactly from that item. Otherwise empty"),
  reference: z.string().describe("For data: the id in square brackets on the fact sheet, without the brackets. For news: the full URL from your search results. For a filing: empty"),
});

const priceCase = (what: string) => z.object({
  eps: z.number().nullable().describe(`Earnings per share in ${what}, about two years out. Null if you can't say`),
  pe: z.number().nullable().describe("The P/E investors would likely pay then, or null"),
  reason: z.string().describe("What happens in this case, in one or two sentences, with claim ids where they apply"),
});

export const answerSchema = z.object({
  verdict: z.enum(["BUY_ZONE", "WATCH", "PASS"]),
  conviction: z.literal([1, 2, 3, 4, 5]).describe("Confidence in the verdict, 5 is highest"),
  thesis: z.string().describe("Two or three sentences"),
  earnings_quality: z.object({
    latest_year_repeatable: z.enum(["yes", "no", "unclear"]),
    explanation: z.string().describe("What in the filing shows whether the latest year's profit can be expected again, with claim ids"),
    normal_eps: z.number().nullable().describe("Diluted earnings per share for an ordinary year, copied from one of your claims that cites the filing or fact sheet. Null if the material gives no fair figure"),
    normal_eps_claim: z.string().describe("The id of the claim that figure comes from, or empty"),
  }),
  max_pe: z.number().nullable().describe("The highest P/E on normal_eps this investor would pay, or null"),
  max_pe_reason: z.string().describe("Why that P/E and not a higher or lower one, in one or two sentences"),
  waiting_for: z.enum(["price", "question", "nothing"]),
  open_question: z.string().describe("If waiting for a question: the question, and where and when the answer should appear. Otherwise empty"),
  bad_case: priceCase("a realistic bad case"),
  good_case: priceCase("a realistic good case"),
  wrong_if: z.string().describe("The one event or number that would prove the idea wrong whatever the price does, in one sentence"),
  key_risks: z.array(z.string()),
  what_would_change_my_mind: z.string(),
  claims: z.array(claim).describe("Every factual claim the memo relies on"),
  memo_md: z.string().describe("The memo, 400 to 700 words of Markdown. Mark each factual claim with its id in square brackets, such as [c3]"),
});
export type Answer = z.infer<typeof answerSchema>;
export type Claim = Answer["claims"][number];

/** unsure: the source is real, but its date couldn't be confirmed. */
export interface Check { claim: string; status: "ok" | "unsure" | "bad"; note: string }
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
      return fact ? { status: "ok", note: `${fact.label}: ${fact.value}` } : { status: "bad", note: `"${c.reference}" is not on the fact sheet` };
    }
    if (c.source === "news") {
      const found = context.news.find((n) => n.url === c.reference);
      if (!found) return { status: "bad", note: "This link was not in the search results" };
      const date = newsDate(found, context.asOf);
      if (!date) return { status: "unsure", note: `${found.title}. A real link, but its date couldn't be confirmed` };
      const old = daysBetween(date, context.asOf) > context.maxNewsAgeDays;
      return { status: old ? "bad" : "ok", note: `${found.title}, ${date}${old ? `. Older than ${context.maxNewsAgeDays} days` : ""}` };
    }
    const section = SOURCE_SECTION[c.source];
    if (c.quote.trim().split(/\s+/).length < MIN_QUOTE_WORDS) return { status: "bad", note: "The quote is missing or too short to check" };
    const quote = normalize(c.quote.trim().replace(/^["“]|["”]$/g, ""));
    if (text[section]?.includes(quote)) return { status: "ok", note: `Found in Item ${section}, ${SECTIONS[section]}` };
    const elsewhere = Object.keys(text).find((id) => text[id]!.includes(quote));
    return elsewhere
      ? { status: "ok", note: `Found in Item ${elsewhere}, not Item ${section} as cited` }
      : { status: "bad", note: "This quote is not in the 10-K sections" };
  };

  const checks = answer.claims.map((c) => ({ claim: c.id, ...check(c) }));
  const ids = new Set(answer.claims.map((c) => c.id));
  const prose = [answer.memo_md, answer.thesis, answer.earnings_quality.explanation, answer.what_would_change_my_mind, ...answer.key_risks].join("\n");
  const cited = new Set([...prose.matchAll(/\[(c\d+(?:\s*,\s*c\d+)*)\]/g)].flatMap((m) => m[1]!.split(/\s*,\s*/)));
  for (const id of cited) if (!ids.has(id)) checks.push({ claim: id, status: "bad", note: "Cited in the memo, but no source was given" });
  if (!cited.size) checks.push({ claim: "memo", status: "bad", note: "The memo cites no sources" });
  return checks;
}

/**
 * The P/E on the earnings the analyst calls normal. The analyst picks the
 * figure and code does the division, but only if the figure is really in a
 * source that was checked.
 */
export function normalPe(answer: Answer, checks: Check[], a: { price: number; facts: FactSheet["facts"]; splitSinceFiling: boolean }): number | null {
  const { normal_eps: eps, normal_eps_claim: id } = answer.earnings_quality;
  const source = answer.claims.find((c) => c.id === id);
  if (eps === null || eps <= 0 || !source || checks.find((c) => c.claim === id)?.status !== "ok") return null;
  // News is checked for its link, not its words, so a figure from there can't be confirmed.
  if (source.source === "news" || (source.source !== "data" && a.splitSinceFiling)) return null;
  const text = source.source === "data" ? a.facts.get(source.reference)!.value : source.quote;
  const figures = [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replaceAll(",", "")));
  return figures.includes(eps) ? a.price / eps : null;
}

/** The price at the highest P/E the analyst would pay. */
export function buyBelow(answer: Answer, pe: number | null, price: number): number | null {
  return pe === null || answer.max_pe === null || answer.max_pe <= 0 ? null : (price / pe) * answer.max_pe;
}

/** The analyst never sees the buy-below price, so its verdict can disagree with it. */
export function priceConflict({ verdict, waiting_for }: Answer, below: number | null, price: number): string | null {
  if (below === null) return null;
  if (verdict === "BUY_ZONE" && price > below) return "The verdict is Buy zone, but today's price is above this analyst's own limit";
  if (verdict === "WATCH" && waiting_for === "price" && price <= below) return "The verdict waits for a better price, but today's is already within this analyst's limit";
  return null;
}
