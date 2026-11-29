-- =====================================================================
-- Reddit Monitor - update 8: counting rules (per client, brand or task) and split payments
-- Run ONCE in Supabase > SQL Editor, after update 7. Safe to run again.
-- =====================================================================

-- A counting rule decides what counts as earned. The most specific rule wins:
-- task, then brand, then client, then everyone. A rule can be limited to posts or comments.
create table if not exists count_rules (
  id uuid primary key default gen_random_uuid(),
  client_id uuid,
  brand_id uuid,
  task_id uuid,                 -- no foreign key on purpose: the rule keeps working for work that was purged
  kind text,                    -- empty = posts and comments, or post, or comment
  counts text not null default 'all',   -- all = every published item, live = only confirmed live, notdel = live or still confirming
  min_days int,                 -- count an item only after it stayed up this many days
  note text,
  created_at timestamptz not null default now()
);
alter table count_rules drop constraint if exists count_rules_kind_check;
alter table count_rules add constraint count_rules_kind_check check (kind is null or kind in ('post','comment'));
alter table count_rules drop constraint if exists count_rules_counts_check;
alter table count_rules add constraint count_rules_counts_check check (counts in ('all','live','notdel'));
alter table count_rules enable row level security;
drop policy if exists cr_admin on count_rules;
create policy cr_admin on count_rules for all to authenticated using (is_admin()) with check (is_admin());

-- One payment can be split across several brands: the parts share a split_id
alter table payments add column if not exists split_id uuid;
