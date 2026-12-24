import { dividendPerShare, totalDebt } from "../screens/result.ts";
import { screenConfig } from "../../config/screens.ts";
import { describeJump, profitJump } from "../screens/one-off.ts";
import { ownerEarnings } from "../screens/buffett.ts";
import type { ScreenedCompany } from "../screens/load.ts";
import type { FundamentalYear } from "../types.ts";

/** One number an analyst may use, with an id to cite it by. */
export interface Fact { id: string; label: string; value: string }
export interface FactSheet { facts: Map<string, Fact>; text: string }

const PERCENT = new Set([
  "dividend_yield", "inventory_growth", "sales_growth", "share_change", "institutional_ownership",
  "gross_margin", "gross_margin_std_dev", "growth", "growth_used",
]);
export const money = (v: number) =>
  Math.abs(v) >= 1e6 ? `${v < 0 ? "-" : ""}$${(Math.abs(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}M` : v.toFixed(2);
const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const formatMetric = (name: string, v: number) => (name.endsWith("_pct") ? `${v.toFixed(1)}%` : PERCENT.has(name) ? percent(v) : money(v));

/** Ratios are worked out here so the model never has to. */
const COLUMNS: [id: string, label: string, value: (y: FundamentalYear, prior?: FundamentalYear) => number | null, format: (v: number) => string][] = [
  ["revenue", "Revenue", (y) => y.revenue, money],
  ["revenue_change", "Revenue change", (y, p) => (y.revenue !== null && p?.revenue ? y.revenue / p.revenue - 1 : null), percent],
  ["gross_margin", "Gross margin", (y) => (y.gross_profit !== null && y.revenue ? y.gross_profit / y.revenue : null), percent],
  ["net_income", "Net income", (y) => y.net_income, money],
  ["net_margin", "Net margin", (y) => (y.net_income !== null && y.revenue ? y.net_income / y.revenue : null), percent],
  ["eps", "Diluted EPS", (y) => y.eps_diluted, (v) => `$${v.toFixed(2)}`],
  ["dividend", "Dividend per share", dividendPerShare, (v) => `$${v.toFixed(2)}`],
  ["cfo", "Operating cash flow", (y) => y.cfo, money],
  ["capex", "Capital spending", (y) => y.capex, money],
  ["owner_earnings", "Owner earnings (operating cash flow less capital spending)", ownerEarnings, money],
  ["roe", "Return on equity", (y) => (y.net_income !== null && y.total_equity !== null && y.total_equity > 0 ? y.net_income / y.total_equity : null), percent],
  ["equity", "Shareholders' equity", (y) => y.total_equity, money],
  ["debt", "Total debt", totalDebt, money],
  ["cash", "Cash", (y) => y.cash, money],
  ["current_assets", "Current assets", (y) => y.current_assets, money],
  ["current_liabilities", "Current liabilities", (y) => y.current_liabilities, money],
  ["total_liabilities", "Total liabilities", (y) => y.total_liabilities, money],
  ["inventory", "Inventory", (y) => y.inventory, money],
  ["shares", "Diluted shares", (y) => y.shares_diluted, (v) => `${(v / 1e6).toFixed(1)}M`],
];

export function buildFactSheet({ company, snapshot: s, results }: ScreenedCompany): FactSheet {
  const facts = new Map<string, Fact>();
  const add = (id: string, label: string, value: string) => {
    facts.set(id, { id, label, value });
    return `[${id}] ${label}: ${value}`;
  };
  const lines = [
    `${company.name} (${company.ticker})`,
    `Sector: ${company.sector ?? "unknown"}. Industry: ${company.industry ?? "unknown"}.`,
    add("price", `Share price on ${s.priceDate}`, `$${s.price.toFixed(2)}`),
    ...(s.marketCap === null ? [] : [add("market_cap", "Market value", money(s.marketCap))]),
    "", "ANNUAL FIGURES (per-share figures are adjusted for stock splits)",
  ];
  const years = s.years.slice(0, 11);
  years.slice(0, 10).forEach((year, i) => {
    lines.push(`Year ended ${year.period_end}`);
    for (const [id, label, value, format] of COLUMNS) {
      const v = value(year, years[i + 1]);
      if (v !== null) lines.push("  " + add(`${id}.${year.period_end}`, label, format(v)));
    }
    if (year.eps_diluted !== null && year.eps_diluted > 0) {
      lines.push("  " + add(`pe.${year.period_end}`, "Today's price divided by this year's EPS", (s.price / year.eps_diluted).toFixed(1)));
    }
    if (year.notes.length) lines.push(`  Data notes: ${year.notes.join("; ")}`);
  });
  const jump = profitJump(s, screenConfig);
  if (jump) lines.push("", add("profit_jump", "Possible one-off profit, find out why", describeJump(jump, screenConfig)));
  lines.push("", "SCREEN RESULTS (rule-based tests, run by code)");
  for (const r of results) {
    lines.push(`${r.screen}: ${r.passed ? "passes every test" : "does not pass every test"}, score ${r.score}${r.tags?.category ? `, category guess: ${r.tags.category}` : ""}`);
    for (const t of r.tests) {
      lines.push(`  ${t.id} ${t.name}: ${t.status.replaceAll("_", " ")}${t.note ? ` (${t.note})` : ""}`);
      for (const [name, v] of Object.entries(t.metrics)) {
        if (v !== null) lines.push("    " + add(`${t.id}.${name}`, `${t.name}, ${name.replaceAll("_", " ")}`, formatMetric(name, v)));
      }
    }
  }
  return { facts, text: lines.join("\n") };
}
