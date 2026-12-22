import { existsSync } from "node:fs";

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
