-- A brief can now use memos from several analyst runs, so it records the memos themselves.

alter table councils alter column run_id drop not null; -- set only when one run was asked for
alter table shortlist add column memo_ids uuid[] not null default '{}';
