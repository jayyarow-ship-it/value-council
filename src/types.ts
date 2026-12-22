export const METRICS = [
  "revenue", "gross_profit", "net_income", "eps_diluted", "dividends_per_share", "dividends_paid",
  "total_equity", "total_assets", "total_liabilities", "current_assets", "current_liabilities",
  "cash", "inventory", "lt_debt", "st_debt", "cfo", "capex", "shares_diluted", "shares_out",
] as const;
export type Metric = (typeof METRICS)[number];

/** Metrics that change basis when the stock splits. */
export const PER_SHARE = ["eps_diluted", "dividends_per_share"] as const;
export const SHARE_COUNTS = ["shares_diluted", "shares_out"] as const;

/** One fiscal year. Dates are ISO yyyy-mm-dd strings. */
export type FundamentalYear = Record<Metric, number | null> & {
  period_end: string;
  fiscal_year: number;
  filed: string;
  per_share_filed: Partial<Record<Metric, string>>;
  notes: string[];
};

export interface Split { date: string; factor: number }
export interface Close { date: string; close: number }

export interface Company {
  ticker: string;
  cik: number;
  name: string;
  sector: string | null;
  industry: string | null;
  index_name: string | null;
  sic: number | null;
  skip_reason: string | null;
  shares_out_latest: number | null;
  shares_out_filed: string | null;
}
