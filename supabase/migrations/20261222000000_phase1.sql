-- Phase 1: universe, fundamentals, prices, splits and screen results.

create table companies (
  ticker text primary key,               -- dash form, e.g. BRK-B
  cik integer not null,
  name text not null,
  sector text,
  industry text,
  index_name text,                       -- sp500 | sp400 | sp600
  sic integer,
  skip_reason text,                      -- set for banks, insurers, REITs and SPACs
  active boolean not null default true,  -- false once it leaves the index
  shares_out_latest double precision,    -- newest cover-page count, as reported
  shares_out_filed date,
  fundamentals_loaded_at timestamptz,
  prices_loaded_at timestamptz
);
create index companies_cik on companies (cik);

-- Values are stored exactly as last reported. Split adjustment happens when
-- screening, using per_share_filed, so a later split never corrupts old rows.
create table fundamentals_annual (
  cik integer not null,
  period_end date not null,
  fiscal_year integer not null,
  filed date not null,                   -- first 10-K for the period
  revenue double precision,
  gross_profit double precision,
  net_income double precision,
  eps_diluted double precision,
  dividends_per_share double precision,
  dividends_paid double precision,
  total_equity double precision,
  total_assets double precision,
  total_liabilities double precision,
  current_assets double precision,
  current_liabilities double precision,
  cash double precision,
  inventory double precision,
  lt_debt double precision,
  st_debt double precision,
  cfo double precision,
  capex double precision,
  shares_diluted double precision,
  shares_out double precision,
  per_share_filed jsonb not null default '{}', -- column -> filing date of the value used
  notes jsonb not null default '[]',           -- values that were derived or inferred
  primary key (cik, period_end)
);

-- Month-end closes for history plus recent daily closes. Not split-adjusted.
create table prices_daily (
  ticker text not null references companies (ticker) on delete cascade,
  date date not null,
  close double precision not null,
  primary key (ticker, date)
);

create table splits (
  ticker text not null references companies (ticker) on delete cascade,
  date date not null,
  factor double precision not null check (factor > 0), -- new shares per old share
  primary key (ticker, date)
);

create table screen_runs (
  run_id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  config jsonb not null
);

create table screen_results (
  run_id uuid not null references screen_runs (run_id) on delete cascade,
  ticker text not null,
  screen text not null check (screen in ('graham', 'netnet', 'lynch', 'buffett')),
  passed boolean not null,
  score double precision not null check (score between 0 and 100),
  metrics_json jsonb not null,
  primary key (run_id, ticker, screen)
);

-- No policies: only the direct database connection can read or write.
alter table companies enable row level security;
alter table fundamentals_annual enable row level security;
alter table prices_daily enable row level security;
alter table splits enable row level security;
alter table screen_runs enable row level security;
alter table screen_results enable row level security;
