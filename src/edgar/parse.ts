import { daysBetween, addDays } from "../lib/dates.ts";
import { METRICS, type FundamentalYear, type Metric } from "../types.ts";
import * as T from "./tags.ts";

export interface Fact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  form: string;
  filed: string;
}
export interface CompanyFacts {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, { units: Record<string, Fact[]> }>>;
}

const isAnnualForm = (form: string) => form.startsWith("10-K");
const isFullYear = (f: Fact) => {
  if (!f.start) return false;
  const days = daysBetween(f.start, f.end);
  return days >= 350 && days <= 380; // covers 52- and 53-week years
};
const newest = (facts: Fact[]) => facts.reduce((a, b) => (b.filed >= a.filed ? b : a));

/** SEC's convention: a year ending in January-May belongs to the prior year. The week's slack covers 52/53-week years. */
export function fiscalYear(periodEnd: string): number {
  const shifted = addDays(periodEnd, -7);
  const year = Number(shifted.slice(0, 4));
  return Number(shifted.slice(5, 7)) < 6 ? year - 1 : year;
}

/**
 * Turns a companyfacts document into one row per fiscal year, newest first.
 * Years are identified by period end date: the API's own `fy` field describes
 * the filing, so comparatives from earlier years carry the wrong year.
 */
export function parseCompanyFacts(doc: CompanyFacts): FundamentalYear[] {
  const gaap = doc.facts["us-gaap"];
  if (!gaap) return []; // e.g. IFRS filers

  // tag -> period end -> annual facts
  const index = new Map<string, Map<string, Fact[]>>();
  for (const [tag, { units }] of Object.entries(gaap)) {
    const facts = units["USD"] ?? units["USD/shares"] ?? units["shares"] ?? [];
    const byEnd = new Map<string, Fact[]>();
    for (const f of facts) {
      if (!isAnnualForm(f.form) || (f.start && !isFullYear(f))) continue;
      const list = byEnd.get(f.end);
      if (list) list.push(f);
      else byEnd.set(f.end, [f]);
    }
    if (byEnd.size) index.set(tag, byEnd);
  }

  // The latest filing wins, so restatements replace the original value.
  const find = (tags: string[], end: string): Fact | null => {
    for (const tag of tags) {
      const facts = index.get(tag)?.get(end);
      if (facts) return newest(facts);
    }
    return null;
  };

  const anchors = [...T.TAGS.net_income!, ...T.TAGS.eps_diluted!, ...T.TAGS.cfo!];
  const firstFiling = new Map<string, Fact>();
  for (const tag of anchors) {
    for (const [end, facts] of index.get(tag) ?? []) {
      for (const f of facts) {
        const current = firstFiling.get(end);
        if (!current || f.filed < current.filed) firstFiling.set(end, f);
      }
    }
  }
  const ends: string[] = [];
  for (const end of [...firstFiling.keys()].sort().reverse()) {
    const later = ends.at(-1);
    if (!later || daysBetween(end, later) >= 300) ends.push(end); // drop stray 12-month periods
  }

  const coverShares = Object.values(doc.facts["dei"]?.["EntityCommonStockSharesOutstanding"]?.units ?? {}).flat();

  return ends.map((end) => {
    const first = firstFiling.get(end)!;
    const row = Object.fromEntries(METRICS.map((m) => [m, null])) as Record<Metric, number | null>;
    const filed: FundamentalYear["per_share_filed"] = {};
    const notes: string[] = [];
    const value = (tags: string[]) => find(tags, end)?.val ?? null;

    for (const [metric, tags] of Object.entries(T.TAGS) as [Metric, string[]][]) {
      const fact = find(tags, end);
      if (!fact) continue;
      row[metric] = fact.val;
      if (metric === "eps_diluted" || metric === "dividends_per_share" || metric === "shares_diluted") {
        filed[metric] = fact.filed;
      }
    }

    const cover = coverShares.filter((f) => f.accn === first.accn && f.val > 0);
    if (cover.length) {
      const fact = newest(cover);
      row.shares_out = fact.val;
      filed.shares_out = fact.filed;
    }

    if (row.gross_profit === null && row.revenue !== null) {
      const cost = value(T.COST_OF_REVENUE);
      if (cost !== null) {
        row.gross_profit = row.revenue - cost;
        notes.push("gross_profit = revenue - cost of revenue");
      }
    }

    if (row.total_liabilities === null && row.total_assets !== null) {
      const equity = value([T.EQUITY_WITH_NCI]) ?? row.total_equity;
      if (equity !== null) {
        row.total_liabilities = row.total_assets - equity;
        notes.push("total_liabilities = assets - equity");
      }
    }

    const cash = value(T.CASH);
    if (cash !== null) row.cash = cash + (value(T.SHORT_TERM_INVESTMENTS) ?? 0);

    const currentLtd = value(T.CURRENT_LONG_TERM_DEBT);
    if (row.lt_debt === null) {
      const total = value(T.TOTAL_LONG_TERM_DEBT);
      if (total !== null) {
        row.lt_debt = Math.max(0, total - (currentLtd ?? 0));
        notes.push("lt_debt = total long-term debt - current portion");
      }
    }
    const debtCurrent = value(["DebtCurrent"]);
    const borrowings = value(T.SHORT_TERM_BORROWINGS);
    if (debtCurrent !== null) row.st_debt = debtCurrent;
    else if (currentLtd !== null || borrowings !== null) row.st_debt = (currentLtd ?? 0) + (borrowings ?? 0);

    // Debt-free companies simply have no debt tags. Only call it zero when
    // nothing else in the filing points to borrowing. Ignore trivia such as
    // fees on an unused credit line.
    if (row.total_assets !== null && row.lt_debt === null) {
      const material = row.total_assets * 0.001;
      const evidence = [...index].some(
        ([tag, byEnd]) => T.DEBT_EVIDENCE.test(tag) && byEnd.get(end)?.some((f) => Math.abs(f.val) > material),
      );
      if (!evidence) {
        row.lt_debt = 0;
        notes.push("lt_debt = 0: no debt reported");
      }
    }
    if (row.lt_debt !== null && row.st_debt === null) {
      row.st_debt = 0;
      notes.push("st_debt = 0: none reported");
    }

    if (row.cfo !== null && row.dividends_paid === null && !row.dividends_per_share) {
      row.dividends_paid = 0;
      notes.push("dividends_paid = 0: none reported");
    }

    return { ...row, period_end: end, fiscal_year: fiscalYear(end), filed: first.filed, per_share_filed: filed, notes };
  });
}

/** Newest cover-page share count from any filing, including 10-Qs. */
export function latestSharesOutstanding(doc: CompanyFacts): { shares: number; filed: string } | null {
  const facts = Object.values(doc.facts["dei"]?.["EntityCommonStockSharesOutstanding"]?.units ?? {})
    .flat()
    .filter((f) => f.val > 0);
  if (!facts.length) return null;
  const fact = newest(facts);
  return { shares: fact.val, filed: fact.filed };
}
