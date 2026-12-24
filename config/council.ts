import type { ModelName } from "./analysts.ts";

/** Settings for the chair, which reads the analysts' memos. Model prices are in analysts.ts. */
export const councilConfig = {
  model: "opus" as ModelName,
  effort: "medium" as const,
  /** Stocks the chair writes up. The rest are only ranked. */
  top: 5,
  maxSpend: 1.5,
  maxOutputTokens: 16_000,
  retries: 1,
  /** Bump when the instructions or the ranking change. */
  promptVersion: 1,
};
export type CouncilConfig = typeof councilConfig;
