-- Update 29: the app remembers what it learns from uploads (column names and labels), shared by the whole team
create table if not exists public.learned_rules(
  kind text not null,
  key text not null,
  rule jsonb not null default '{}'::jsonb,
  uses int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key(kind,key));
alter table public.learned_rules enable row level security;
drop policy if exists lr_staff on public.learned_rules;
create policy lr_staff on public.learned_rules for all using (is_staff()) with check (is_staff());
grant select,insert,update,delete on public.learned_rules to authenticated;
select 'learned_rules ready' as done;
