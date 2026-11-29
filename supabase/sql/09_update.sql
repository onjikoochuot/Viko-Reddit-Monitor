-- =====================================================================
-- Reddit Monitor - update 9: step-by-step pricing (per brand or client) and "drafted" counting
-- Run ONCE in Supabase > SQL Editor, after update 8. Safe to run again.
-- =====================================================================

-- One pricing plan per brand (or per client, or one for everyone else).
--   model = task  : you charge per post and per comment (the prices live in "rates", what counts in "count_rules")
--   model = hour  : you charge per hour. hours_mode = fixed (a set number of hours), week, month (hours per period) or logged (hours you log)
--   model = fixed : you charge one agreed amount, once or every week / month / year
create table if not exists price_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id) on delete cascade,
  brand_id uuid references brands(id) on delete cascade,
  model text not null,
  rate numeric(12,2),
  hours_mode text,
  hours numeric(10,2),
  amount numeric(12,2),
  period text,
  start_on date,
  end_on date,
  note text,
  created_at timestamptz not null default now()
);
alter table price_plans drop constraint if exists price_plans_model_check;
alter table price_plans add constraint price_plans_model_check check (model in ('task','hour','fixed'));
alter table price_plans drop constraint if exists price_plans_mode_check;
alter table price_plans add constraint price_plans_mode_check check (hours_mode is null or hours_mode in ('fixed','week','month','logged'));
alter table price_plans drop constraint if exists price_plans_period_check;
alter table price_plans add constraint price_plans_period_check check (period is null or period in ('once','week','month','year'));
alter table price_plans drop constraint if exists price_plans_scope_check;
alter table price_plans add constraint price_plans_scope_check check (client_id is null or brand_id is null);
alter table price_plans drop constraint if exists price_plans_money_check;
alter table price_plans add constraint price_plans_money_check check ((rate is null or rate >= 0) and (amount is null or amount >= 0) and (hours is null or hours >= 0));
create unique index if not exists price_plans_one_brand on price_plans (brand_id) where brand_id is not null;
create unique index if not exists price_plans_one_client on price_plans (client_id) where client_id is not null;
create unique index if not exists price_plans_one_all on price_plans ((true)) where client_id is null and brand_id is null;
alter table price_plans enable row level security;
drop policy if exists pp_admin on price_plans;
create policy pp_admin on price_plans for all to authenticated using (is_admin()) with check (is_admin());

-- A new way to count: everything drafted, even before it is published
alter table count_rules drop constraint if exists count_rules_counts_check;
alter table count_rules add constraint count_rules_counts_check check (counts in ('drafted','all','live','notdel'));
