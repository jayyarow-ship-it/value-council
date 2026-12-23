-- Phase 2: 10-K sections, analyst runs and memos.

create table filings (
  accession text primary key,
  cik integer not null,
  form text not null,
  period_end date not null,
  filed date not null,
  url text not null,
  sections jsonb not null,               -- item number -> text; a section that wasn't found is absent
  fetched_at timestamptz not null default now()
);

create table analyst_runs (
  run_id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  config jsonb not null                  -- model, effort, spending limit, prompt version
);

create table memos (
  memo_id uuid primary key default gen_random_uuid(),
  run_id uuid not null references analyst_runs (run_id),
  created_at timestamptz not null default now(),
  ticker text not null,
  analyst text not null check (analyst in ('graham', 'lynch', 'buffett')),
  model text not null,
  verdict text check (verdict in ('BUY_ZONE', 'WATCH', 'PASS')), -- null if the analyst failed
  conviction integer check (conviction between 1 and 5),
  memo_md text,
  memo_json jsonb,                       -- the whole answer
  checks jsonb not null default '[]',    -- result of checking each cited source
  fact_sheet text not null,              -- exactly what the analyst was given
  price double precision not null,
  price_date date not null,
  accession text not null,
  usage jsonb not null,
  cost_usd double precision not null,
  error text,
  unique (run_id, ticker, analyst),
  check ((verdict is null) = (error is not null))
);

-- Verdicts are a scorecard, so they can be added but not changed or removed.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;
create trigger append_only before update or delete on memos for each row execute function refuse_change();
create trigger no_truncate before truncate on memos for each statement execute function refuse_change();
create trigger append_only before update or delete on analyst_runs for each row execute function refuse_change();
create trigger no_truncate before truncate on analyst_runs for each statement execute function refuse_change();

alter table filings enable row level security;
alter table analyst_runs enable row level security;
alter table memos enable row level security;
