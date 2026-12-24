import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { AnalystConfig, ModelPrice } from "../../config/analysts.ts";
import type { Filing } from "../filings/load.ts";
import { answerSchema, buyBelow, checkSources, normalPe, type Answer, type Check, type NewsResult } from "./answer.ts";
import { addUsage, cost, noUsage, worstCase, type Budget, type Usage } from "./budget.ts";
import type { FactSheet } from "./facts.ts";
import { brief, material, SYSTEM, type AnalystName } from "./prompts.ts";

export type Send = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
/** Streams, because a long answer can outlast an ordinary request. */
export const sendWith = (client: Anthropic): Send => (params) => client.messages.stream(params).finalMessage();

export interface MemoRecord {
  ticker: string;
  analyst: AnalystName;
  model: string;
  answer: Answer | null;
  checks: Check[];
  normal_pe: number | null;
  buy_below: number | null;
  fact_sheet: string;
  price: number;
  price_date: string;
  accession: string;
  usage: Usage;
  cost_usd: number;
  error: string | null;
}

export interface Assignment {
  ticker: string;
  price: number;
  priceDate: string;
  facts: FactSheet;
  filing: Filing;
  /** The filing's per-share figures are then on the old basis. */
  splitSinceFiling: boolean;
  asOf: string;
}

export class OutOfBudget extends Error {}

/** Problems that every later request would hit too: a bad key, no credit, a rejected request. */
export const isFatal = (error: unknown) =>
  error instanceof OutOfBudget ||
  (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) || // no credentials
  (error instanceof Anthropic.APIError && error.status !== undefined && error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status));

export function jsonFormat(schema: z.ZodType) {
  const { type, schema: json } = zodOutputFormat(schema);
  return { type, schema: json };
}
const format = jsonFormat(answerSchema);
const MAX_RESUMES = 5;

export const readUsage = (u: Anthropic.Usage): Usage => ({
  input: u.input_tokens, output: u.output_tokens,
  cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0,
  searches: u.server_tool_use?.web_search_requests ?? 0,
});

const newsFrom = (content: Anthropic.ContentBlock[]): NewsResult[] =>
  content.flatMap((b) =>
    b.type === "web_search_tool_result" && Array.isArray(b.content)
      ? b.content.map(({ url, title, page_age }) => ({ url, title, page_age }))
      : []);

export function parseJson<T>(message: Anthropic.Message, schema: z.ZodType<T>): T {
  if (message.stop_reason !== "end_turn") throw new Error(`the answer stopped early (${message.stop_reason})`);
  const text = message.content.findLast((b) => b.type === "text")?.text;
  if (!text) throw new Error("the answer was empty");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("the answer was not valid JSON");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error(`the answer didn't fit the form: ${parsed.error.issues[0]!.path.join(".")} ${parsed.error.issues[0]!.message}`);
  return parsed.data;
}

/**
 * One analyst, one stock. The analyst has a single tool, web search, which runs
 * on Anthropic's side: it can't reach the database, files or anything else here.
 */
export async function analyze(
  send: Send, analyst: AnalystName, a: Assignment, model: ModelPrice, config: AnalystConfig, budget: Budget,
): Promise<MemoRecord> {
  const shared = material(a.facts, a.filing, a.asOf);
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: model.id,
    max_tokens: config.maxOutputTokens,
    thinking: { type: "adaptive" },
    output_config: { effort: config.effort, format },
    system: SYSTEM,
    // Called directly, so every result it returns is in the response and can be checked.
    tools: [{ type: "web_search_20260318", name: "web_search", max_uses: config.search.maxPerMemo, allowed_callers: ["direct"] }],
    messages: [{
      role: "user",
      content: [
        { type: "text", text: shared, cache_control: { type: "ephemeral" } },
        { type: "text", text: brief(analyst, config.search) },
      ],
    }],
  };
  const reserve = worstCase(SYSTEM.length + shared.length, model, config);

  let usage = noUsage();
  const request = async (messages: Anthropic.MessageParam[]) => {
    if (!budget.allows(reserve)) throw new OutOfBudget(`the next memo could cost up to $${reserve.toFixed(2)}, which might pass the $${budget.limit.toFixed(2)} limit`);
    const message = await send({ ...params, messages });
    const used = readUsage(message.usage);
    usage = addUsage(usage, used);
    budget.spent += cost(used, model, config.search);
    return message;
  };

  const attempt = async () => {
    const messages = [...params.messages];
    const news: NewsResult[] = [];
    for (let i = 0; i <= MAX_RESUMES; i++) {
      const message = await request(messages);
      news.push(...newsFrom(message.content));
      if (message.stop_reason !== "pause_turn") return { answer: parseJson(message, answerSchema), news };
      messages.push({ role: "assistant", content: message.content }); // a paused search carries on from here
    }
    throw new Error("the search never finished");
  };

  const record = (answer: Answer | null, checks: Check[], error: string | null): MemoRecord => {
    const normal_pe = answer && normalPe(answer, checks, { ...a, facts: a.facts.facts });
    return {
      ticker: a.ticker, analyst, model: model.id, answer, checks, normal_pe, buy_below: answer && buyBelow(answer, normal_pe, a.price),
      fact_sheet: a.facts.text, price: a.price, price_date: a.priceDate, accession: a.filing.accession,
      usage, cost_usd: cost(usage, model, config.search), error,
    };
  };

  for (let tries = 0; ; tries++) {
    try {
      const { answer, news } = await attempt();
      return record(answer, checkSources(answer, {
        sections: a.filing.sections, facts: a.facts.facts, news, asOf: a.asOf, maxNewsAgeDays: config.search.maxNewsAgeDays,
      }), null);
    } catch (error) {
      const fatal = isFatal(error);
      // Money already spent is always logged. The next memo will hit the same problem and stop the run.
      if (fatal && !usage.output) throw error;
      // The SDK has already retried connection problems and busy servers.
      const retry = !fatal && !(error instanceof Anthropic.APIError) && tries < config.retries;
      if (!retry) return record(null, [], (error as Error).message);
    }
  }
}
