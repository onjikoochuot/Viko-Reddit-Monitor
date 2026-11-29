-- =====================================================================
-- Reddit Monitor - update 10: pricing set up on each brand (drafts, pause, history), fixed-price earnings
-- Run ONCE in Supabase > SQL Editor (after update 8). Safe to run again.
-- You do NOT need update 9: this one includes everything from it.
-- =====================================================================

-- A pricing record belongs to one brand. A brand can have many over time (old ones are kept as history).
create table if not exists price_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id) on delete cascade,
  brand_id uuid references brands(id) on delete cascade,
  model text not null,            -- task | hour | fixed
  rate numeric(12,2),             -- hourly rate
  hours_mode text,                -- hourly: fixed (total hours) | week | month | logged (hours you enter yourself)
  hours numeric(10,2),
  amount numeric(12,2),           -- fixed: the agreed total for the work
  period text,
  start_on date,
  end_on date,
  note text,
  created_at timestamptz not null default now()
);
alter table price_plans add column if not exists status text not null default 'active';     -- draft | active | paused | completed
alter table price_plans add column if not exists method text;                              -- hourly: auto | manual
alter table price_plans add column if not exists post_price numeric(12,2);
alter table price_plans add column if not exists comment_price numeric(12,2);
alter table price_plans add column if not exists counts text;                              -- per task: all | live
alter table price_plans add column if not exists pauses jsonb not null default '[]'::jsonb; -- [{from,to}] every pause, so paused days never count
alter table price_plans add column if not exists replaces_id uuid references price_plans(id) on delete set null;
alter table price_plans add column if not exists published_at timestamptz;

alter table price_plans drop constraint if exists price_plans_model_check;
alter table price_plans add constraint price_plans_model_check check (model in ('task','hour','fixed'));
alter table price_plans drop constraint if exists price_plans_mode_check;
alter table price_plans add constraint price_plans_mode_check check (hours_mode is null or hours_mode in ('fixed','week','month','logged'));
alter table price_plans drop constraint if exists price_plans_period_check;
alter table price_plans add constraint price_plans_period_check check (period is null or period in ('once','week','month','year'));
alter table price_plans drop constraint if exists price_plans_status_check;
alter table price_plans add constraint price_plans_status_check check (status in ('draft','active','paused','completed'));
alter table price_plans drop constraint if exists price_plans_method_check;
alter table price_plans add constraint price_plans_method_check check (method is null or method in ('auto','manual'));
alter table price_plans drop constraint if exists price_plans_counts_check;
alter table price_plans add constraint price_plans_counts_check check (counts is null or counts in ('all','live'));
alter table price_plans drop constraint if exists price_plans_scope_check;
alter table price_plans drop constraint if exists price_plans_money_check;
alter table price_plans add constraint price_plans_money_check check ((rate is null or rate >= 0) and (amount is null or amount >= 0) and (hours is null or hours >= 0) and (post_price is null or post_price >= 0) and (comment_price is null or comment_price >= 0));
-- several records per brand are allowed now (history), so the one-per-brand rules from update 9 go away
drop index if exists price_plans_one_brand;
drop index if exists price_plans_one_client;
drop index if exists price_plans_one_all;
create index if not exists price_plans_brand_idx on price_plans (brand_id);
alter table price_plans enable row level security;
drop policy if exists pp_admin on price_plans;
create policy pp_admin on price_plans for all to authenticated using (is_admin()) with check (is_admin());

-- Fixed-price work: the amount you recognise as earned so far (the agreed total is not "earned" until you say so)
create table if not exists plan_earnings (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references price_plans(id) on delete cascade,
  brand_id uuid references brands(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  earned_on date not null default current_date,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists plan_earnings_plan_idx on plan_earnings (plan_id);
alter table plan_earnings enable row level security;
drop policy if exists pe_admin on plan_earnings;
create policy pe_admin on plan_earnings for all to authenticated using (is_admin()) with check (is_admin());

-- "Everything drafted" counting (from update 9) stays available for older brands
alter table count_rules drop constraint if exists count_rules_counts_check;
alter table count_rules add constraint count_rules_counts_check check (counts in ('drafted','all','live','notdel'));
