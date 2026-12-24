import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { main, parseTickers } from "./args.ts";
import { analystConfig as config, type ModelName } from "../../config/analysts.ts";
import { screenConfig } from "../../config/screens.ts";
import { analyze, sendWith, type Assignment, type MemoRecord } from "../analysts/analyze.ts";
import { Budget, typicalCost } from "../analysts/budget.ts";
import { buildFactSheet } from "../analysts/facts.ts";
import { ANALYSTS, material, SYSTEM, type AnalystName } from "../analysts/prompts.ts";
import { priceConflict } from "../analysts/answer.ts";
import { FOOTER, priceGap, reportHtml, sourceSummary } from "../analysts/report.ts";
import { connect, listCompanies, loadScreenData, saveMemo, startAnalystRun } from "../db/repo.ts";
import { EdgarClient } from "../edgar/client.ts";
import { loadFiling, missingSections } from "../filings/load.ts";
import { daysBetween, today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";
import { printSkipped, screenCompanies, type ScreenedCompany } from "../screens/load.ts";
import { describeJump, profitJump } from "../screens/one-off.ts";
import { funnel } from "../screens/run.ts";

const usage = "Say which stocks: npm run analyze -- --ticker DECK,BKE,AZZ (or --top 10)";
const positive = (name: string, value: string) => {
  const n = Number(value);
  if (!(n > 0)) throw new Error(`--${name} must be a number above zero`);
  return n;
};

main(async () => {
  const { values } = parseArgs({
    options: {
      ticker: { type: "string" }, top: { type: "string" }, analyst: { type: "string" },
      model: { type: "string", default: config.defaultModel }, "max-spend": { type: "string", default: String(config.maxSpend) },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const tickers = parseTickers(values.ticker);
  if (Boolean(tickers?.length) === Boolean(values.top)) throw new Error(usage);
  const top = values.top ? positive("top", values.top) : 0;
  const limit = positive("max-spend", values["max-spend"]);
  if (!Object.hasOwn(config.models, values.model)) throw new Error(`--model must be one of ${Object.keys(config.models).join(", ")}`);
  const model = config.models[values.model as ModelName];
  if (values.analyst && !ANALYSTS.includes(values.analyst as AnalystName)) throw new Error(`--analyst must be one of ${ANALYSTS.join(", ")}`);
  const analysts = values.analyst ? [values.analyst as AnalystName] : ANALYSTS;

  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    const asOf = today();
    const companies = await listCompanies(db, tickers);
    const unknown = tickers?.filter((t) => !companies.some((c) => c.ticker === t)) ?? [];
    if (unknown.length) console.warn(`Not in the universe: ${unknown.join(", ")}`);
    const { stocks, skipped } = await screenCompanies(db, companies, screenConfig, asOf);
    if (tickers) printSkipped(skipped);
    const chosen: ScreenedCompany[] = tickers
      ? stocks
      : funnel(stocks, screenConfig).slice(0, top).map(({ ticker }) => stocks.find((s) => s.ticker === ticker)!);

    // Read every filing before spending anything.
    const edgar = new EdgarClient(requireEnv("SEC_USER_AGENT"));
    const work: { stock: ScreenedCompany; assignment: Assignment }[] = [];
    let expected = 0;
    for (const stock of chosen) {
      const { ticker, snapshot } = stock;
      try {
        const filing = await loadFiling(db, edgar, stock.company.cik);
        const missing = missingSections(filing.sections);
        if (missing.includes("1") || missing.includes("7")) {
          console.warn(`${ticker}: skipped, couldn't read Item ${missing.join(" or ")} of its 10-K`);
          continue;
        }
        if (missing.length) console.warn(`${ticker}: couldn't read Item ${missing.join(", ")}; the analysts will be told`);
        if (Math.abs(daysBetween(filing.period_end, snapshot.years[0]!.period_end)) > 10) {
          console.warn(`${ticker}: skipped, its 10-K covers ${filing.period_end} but the loaded figures end ${snapshot.years[0]!.period_end}. Run npm run load:fundamentals -- --ticker ${ticker}`);
          continue;
        }
        const facts = buildFactSheet(stock);
        const { splits } = await loadScreenData(db, stock.company);
        const splitSinceFiling = splits.some((s) => s.date > filing.filed && s.date <= snapshot.priceDate);
        expected += typicalCost(SYSTEM.length + material(facts, filing, asOf).length, model, config, analysts.length);
        work.push({ stock, assignment: { ticker, price: snapshot.price, priceDate: snapshot.priceDate, facts, filing, splitSinceFiling, asOf } });
      } catch (error) {
        console.error(`${ticker}: skipped, ${(error as Error).message}`);
      }
    }
    if (!work.length) return console.log("Nothing to analyze");
    console.log(`\nMemos to write: ${work.length * analysts.length}, on ${work.map((w) => w.assignment.ticker).join(", ")} with ${model.id}`);
    console.log(`Expected cost about $${expected.toFixed(2)}, limit $${limit.toFixed(2)}`);
    for (const { stock } of work) {
      const jump = profitJump(stock.snapshot, screenConfig);
      if (jump) console.log(`⚠ ${stock.ticker}: possible one-off profit, ${describeJump(jump, screenConfig)}`);
    }
    if (values["dry-run"]) return console.log("Dry run: nothing was sent or spent");

    const send = sendWith(new Anthropic());
    const budget = new Budget(limit);
    const { effort, promptVersion, search, maxOutputTokens } = config;
    const runId = await startAnalystRun(db, { model: model.id, effort, promptVersion, search, maxOutputTokens, limit });
    const folder = `memos/${asOf}-${runId.slice(0, 8)}`;
    let stopped: Error | null = null;
    const all: MemoRecord[] = [];
    for (const { stock, assignment } of work) {
      const memos: MemoRecord[] = [];
      // One at a time, so the second and third analysts reuse the cached filing.
      for (const analyst of analysts) {
        try {
          const memo = await analyze(send, analyst, assignment, model, config, budget);
          memos.push(memo);
          all.push(memo);
          await saveMemo(db, runId, memo);
          console.log(`${memo.ticker.padEnd(6)}${analyst.padEnd(9)}${memo.answer
            ? `${memo.answer.verdict.padEnd(9)} conviction ${memo.answer.conviction}, repeatable earnings: ${memo.answer.earnings_quality.latest_year_repeatable}${memo.normal_pe === null ? "" : `, P/E on normal earnings ${memo.normal_pe.toFixed(1)}`}, ${sourceSummary(memo)}`
            : `failed: ${memo.error}`}, $${memo.cost_usd.toFixed(2)}`);
          if (memo.buy_below !== null) console.log(`${" ".repeat(15)}${priceGap(memo.buy_below, memo.price)}`);
          if (memo.answer?.waiting_for === "question") console.log(`${" ".repeat(15)}waiting for: ${memo.answer.open_question}`);
          const conflict = memo.answer && priceConflict(memo.answer, memo.buy_below, memo.price);
          if (conflict) console.log(`${" ".repeat(15)}⚠ ${conflict}`);
        } catch (error) {
          stopped = error as Error;
          break;
        }
      }
      if (memos.length) {
        await mkdir(folder, { recursive: true });
        const { filing } = assignment;
        await writeFile(`${folder}/${assignment.ticker}.html`, reportHtml(stock, filing, missingSections(filing.sections), memos, asOf));
      }
      if (stopped) break;
    }
    if (all.some((m) => m.buy_below !== null)) {
      console.log("\nThe most each analyst would pay (blank = no price)");
      console.table(work.filter((w) => all.some((m) => m.ticker === w.assignment.ticker)).map(({ assignment: { ticker, price } }) => ({
        Ticker: ticker, Today: price.toFixed(2),
        ...Object.fromEntries(analysts.map((name) => [name, all.find((m) => m.ticker === ticker && m.analyst === name)?.buy_below?.toFixed(2) ?? ""])),
      })));
    }
    console.log(`\nSpent about $${budget.spent.toFixed(2)}`);
    if (budget.spent > 0) console.log(`Read the memos: open ${folder}/*.html`);
    if (stopped instanceof Anthropic.AuthenticationError) throw new Error("Anthropic didn't accept the API key. Check ANTHROPIC_API_KEY in .env");
    if (stopped instanceof Anthropic.AnthropicError && !(stopped instanceof Anthropic.APIError)) {
      throw new Error("No Anthropic API key found. Add ANTHROPIC_API_KEY=... to .env");
    }
    if (stopped) throw new Error(`Stopped early: ${stopped.message}`);
    console.log(FOOTER);
  } finally {
    await db.end();
  }
});
