/** Settings for the analyst step. Prices are US dollars per million tokens, checked 2026-12-23. */
export const analystConfig = {
  models: {
    sonnet: { id: "claude-sonnet-5-6", input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
    opus: { id: "claude-opus-5-6", input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  },
  defaultModel: "sonnet" as const,
  effort: "medium" as const,
  /** A memo is not started if it could take the run past this many dollars. */
  maxSpend: 5,
  /** Includes the model's private reasoning, which is billed as output. */
  maxOutputTokens: 32_000,
  /** Extra tries when an answer is malformed or cut off. Each one is billed. */
  retries: 1,
  search: { maxPerMemo: 3, costEach: 0.01, tokensEach: 15_000, maxNewsAgeDays: 90 },
  /** Bump when the instructions change, so logged verdicts can be compared fairly. */
  promptVersion: 2,
};
export type AnalystConfig = typeof analystConfig;
export type ModelName = keyof AnalystConfig["models"];
export type ModelPrice = AnalystConfig["models"][ModelName];
