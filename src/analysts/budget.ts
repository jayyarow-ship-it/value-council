import type { AnalystConfig, ModelPrice } from "../../config/analysts.ts";

export interface Usage { input: number; cacheWrite: number; cacheRead: number; output: number; searches: number }
export const noUsage = (): Usage => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0, searches: 0 });
export const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output, searches: a.searches + b.searches,
});

export const cost = (u: Usage, price: ModelPrice, search: AnalystConfig["search"]) =>
  (u.input * price.input + u.cacheWrite * price.cacheWrite + u.cacheRead * price.cacheRead + u.output * price.output) / 1e6 +
  u.searches * search.costEach;

/** Filings run at roughly four characters a token; three errs on the expensive side. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 3);

/** The model rereads earlier search results after each search, so they add up. */
const searchTokens = ({ maxPerMemo: n, tokensEach }: AnalystConfig["search"]) => (tokensEach * n * (n + 1)) / 2;

/** The most one request should cost: no help from the cache, every search used, longest answer. */
export const worstCase = (promptChars: number, price: ModelPrice, c: AnalystConfig) =>
  cost({
    input: searchTokens(c.search), cacheWrite: estimateTokens(promptChars),
    cacheRead: estimateTokens(promptChars) * c.search.maxPerMemo, output: c.maxOutputTokens, searches: c.search.maxPerMemo,
  }, price, c.search);

/** A likelier figure for one stock and `memos` analysts sharing the cached filing. */
export const typicalCost = (promptChars: number, price: ModelPrice, c: AnalystConfig, memos: number) => {
  const prompt = promptChars / 4;
  const searches = Math.min(2, c.search.maxPerMemo);
  return cost({
    input: memos * searchTokens({ ...c.search, maxPerMemo: searches }), cacheWrite: prompt,
    cacheRead: prompt * (memos * (searches + 1) - 1), output: memos * 8000, searches: memos * searches,
  }, price, c.search);
};

export class Budget {
  spent = 0;
  constructor(readonly limit: number) {}
  allows = (amount: number) => this.spent + amount <= this.limit;
}
