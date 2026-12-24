-- Phase 3: the chair's briefs and the ranked shortlist.

create table councils (
  council_id uuid primary key default gen_random_uuid(),
  run_id uuid not null references analyst_runs (run_id),
  created_at timestamptz not null default now(),
  config jsonb not null,
  model text not null,
  overview text,                         -- null if the chair failed
  usage jsonb not null,
  cost_usd double precision not null,
  error text,
  check ((overview is null) = (error is not null))
);

create table shortlist (
  council_id uuid not null references councils (council_id),
  ticker text not null,
  rank integer not null,
  price double precision not null,
  price_date date not null,
  analysts_under integer not null,       -- how many analysts' price limits are met
  average_drop double precision not null, -- 0 = every limit met, 1 = no analyst named a price
  brief jsonb,                           -- the chair's write-up; null below the top few
  problems jsonb not null default '[]',  -- figures or claims that failed a check
  primary key (council_id, ticker)
);

create trigger append_only before update or delete on councils for each row execute function refuse_change();
create trigger no_truncate before truncate on councils for each statement execute function refuse_change();
create trigger append_only before update or delete on shortlist for each row execute function refuse_change();
create trigger no_truncate before truncate on shortlist for each statement execute function refuse_change();

alter table councils enable row level security;
alter table shortlist enable row level security;
