import { parseArgs } from "node:util";
import { main, parseTickers } from "./args.ts";
import { screenConfig as config } from "../../config/screens.ts";
import { connect, listCompanies, saveRun } from "../db/repo.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";
import type { ScreenName, ScreenResult } from "../screens/result.ts";
import { describeJump, profitJump } from "../screens/one-off.ts";
import { printSkipped, screenCompanies, type ScreenedCompany } from "../screens/load.ts";
import { funnel, SCREENS, type Screened } from "../screens/run.ts";

const MARK = { pass: "✓", fail: "✗", not_evaluated: "?", not_applicable: "–" } as const;
const cell = (r?: ScreenResult) => (r ? `${r.passed ? "✓ " : "  "}${r.score}` : "");

function printDetail({ ticker, results, snapshot }: ScreenedCompany) {
  const jump = profitJump(snapshot, config);
  if (jump) console.log(`\n⚠ ${ticker}: possible one-off profit, ${describeJump(jump, config)}`);
  for (const r of results) {
    console.log(`\n${ticker} ${r.screen}: ${r.passed ? "PASS" : "no pass"}, score ${r.score}${r.tags?.category ? `, ${r.tags.category}` : ""}`);
    for (const t of r.tests) {
      const metrics = Object.entries(t.metrics)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => `${k}=${Math.abs(v!) >= 1e6 ? `${(v! / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}M` : Number(v!.toFixed(3))}`);
      console.log(`  ${MARK[t.status]} ${t.id} ${t.name}${t.bonus ? " (bonus)" : ""}: ${[t.note, ...metrics].filter(Boolean).join(", ")}`);
    }
  }
}

main(async () => {
  const { values } = parseArgs({
    options: {
      ticker: { type: "string" },
      screen: { type: "string" },
      "near-misses": { type: "boolean", default: false },
    },
  });
  if (values.screen && !(values.screen in SCREENS)) throw new Error(`--screen must be one of ${Object.keys(SCREENS).join(", ")}`);
  const only = values.screen as ScreenName | undefined;
  const tickers = parseTickers(values.ticker);
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const companies = await listCompanies(db, tickers);
    const unknown = tickers?.filter((t) => !companies.some((c) => c.ticker === t)) ?? [];
    if (unknown.length) console.warn(`Not in the universe: ${unknown.join(", ")}`);

    const { stocks, skipped } = await screenCompanies(db, companies, config, today(), only);

    if (tickers) {
      stocks.forEach(printDetail);
    } else {
      const names = new Map(companies.map((c) => [c.ticker, c.name]));
      const jumps = new Map(stocks.map((s) => [s.ticker, profitJump(s.snapshot, config)]));
      const table = (rows: Screened[]) =>
        console.table(rows.map((s) => {
          const by = (n: ScreenName) => s.results.find((r) => r.screen === n);
          return {
            Ticker: s.ticker, Name: names.get(s.ticker)!.slice(0, 28),
            Graham: cell(by("graham")), Lynch: cell(by("lynch")), Buffett: cell(by("buffett")),
            Category: by("lynch")?.tags?.category ?? "",
            Warning: jumps.get(s.ticker) ? "⚠ one-off profit?" : "",
          };
        }));
      if (only !== "netnet") {
        const candidates = funnel(stocks, config);
        const shown = values["near-misses"] ? candidates.filter((c) => !c.best.passed) : candidates;
        console.log(values["near-misses"] ? "\nNear misses" : "\nCandidates (✓ = full pass)");
        shown.length ? table(shown) : console.log("None");
        const flagged = shown.filter((s) => jumps.get(s.ticker));
        if (flagged.length) console.log("⚠ The latest profit is far above recent years, so the stock may only look cheap:");
        for (const s of flagged) console.log(`  ${s.ticker}: ${describeJump(jumps.get(s.ticker)!, config)}`);
      }
      const netnets = stocks.filter((s) => s.results.some((r) => r.screen === "netnet" && r.passed));
      if (netnets.length) console.log(`\nNet-nets, often cheap for a reason: ${netnets.map((s) => s.ticker).join(", ")}`);
    }

    console.log(`\nScreened ${stocks.length} of ${companies.length}`);
    printSkipped(skipped);
    // Partial runs are for looking around; only full runs are recorded.
    if (!tickers && !only && stocks.length) console.log(`Saved run ${await saveRun(db, config, stocks)}`);
    console.log("Idea generation, not investment advice.");
  } finally {
    await db.end();
  }
});
