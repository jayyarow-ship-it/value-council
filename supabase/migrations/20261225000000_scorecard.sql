-- Ideas from every source, each with its exit plan, and the prices that score them.

create table ideas (
  idea_id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null,                  -- graham, lynch, buffett, chair, or an outside name such as bulltard
  ticker text not null,
  short boolean not null default false,
  opened date not null,                  -- the entry is the first close after this day
  thesis text not null,
  wrong_if text,                         -- what would prove it wrong, whatever the price does
  downside double precision check (downside > 0), -- prices are in the shares of the day it opened
  upside double precision check (upside > 0),
  stop_pct double precision not null,    -- used when there is no downside price
  gain_target double precision,          -- sell after this gain
  hold_months integer check (hold_months > 0), -- null = no limit
  memo_id uuid references memos (memo_id),
  council_id uuid references councils (council_id)
);
create unique index ideas_one_per_memo on ideas (memo_id);

-- Ideas can't be edited, so a mistake is cancelled in the open.
create table idea_voids (
  idea_id uuid primary key references ideas (idea_id),
  created_at timestamptz not null default now(),
  reason text not null
);

-- Daily prices for the benchmark and every stock with an idea. Market data, so it is refreshed in place.
create table tracked_prices (
  ticker text not null,
  date date not null,
  close double precision not null,
  adj_close double precision not null,   -- includes dividends and splits
  split double precision not null default 1, -- new shares per old share, on that day
  primary key (ticker, date)
);

-- What the daily check has already told the reader.
create table alerts (
  key text primary key,
  created_at timestamptz not null default now(),
  message text not null
);

alter table councils add column pick text; -- the chair's idea, or null if nothing is worth buying

create trigger append_only before update or delete on ideas for each row execute function refuse_change();
create trigger no_truncate before truncate on ideas for each statement execute function refuse_change();
create trigger append_only before update or delete on idea_voids for each row execute function refuse_change();
create trigger no_truncate before truncate on idea_voids for each statement execute function refuse_change();

alter table ideas enable row level security;
alter table idea_voids enable row level security;
alter table tracked_prices enable row level security;
alter table alerts enable row level security;
