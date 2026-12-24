import { existsSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

if (existsSync(".env")) process.loadEnvFile(".env");

/** "ko, brk.b" -> ["KO", "BRK-B"] */
export const parseTickers = (value?: string) =>
  value?.split(",").map((t) => t.trim().toUpperCase().replaceAll(".", "-")).filter(Boolean);

export function main(run: () => Promise<void>) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message || error : error);
    process.exitCode = 1;
  });
}

export function positive(name: string, value: string): number {
  const n = Number(value);
  if (!(n > 0)) throw new Error(`--${name} must be a number above zero`);
  return n;
}

/** Puts the usual sign-in problems in plain words. */
export function explain(error: Error): Error {
  if (error instanceof Anthropic.AuthenticationError) return new Error("Anthropic didn't accept the API key. Check ANTHROPIC_API_KEY in .env");
  if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
    return new Error("No Anthropic API key found. Add ANTHROPIC_API_KEY=... to .env");
  }
  return new Error(`Stopped early: ${error.message}`);
}
