-- 39_update.sql  Saving data and API credit. Adds only. Safe to run more than once.
-- 1. A change counter: the website reads this tiny number every 30 seconds and loads the full data only when it changed.
create table if not exists public.rm_stamp (id int primary key default 1 check (id = 1), n bigint not null default 0, at timestamptz not null default now());
alter table public.rm_stamp enable row level security;
insert into public.rm_stamp(id, n) values (1, 0) on conflict (id) do nothing;
create or replace function public.rm_stamp_bump() returns trigger language plpgsql security definer set search_path = public as $$
begin update rm_stamp set n = n + 1, at = now() where id = 1; return null; end $$;
revoke all on function public.rm_stamp_bump() from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['brands','tasks','pieces','profiles','clients','suggestions'] loop
    -- only real changes count: a row added or removed, or a row whose values really changed
    execute format('drop trigger if exists rm_stamp_t on public.%I', t);
    execute format('drop trigger if exists rm_stamp_iu on public.%I', t);
    execute format('drop trigger if exists rm_stamp_u on public.%I', t);
    execute format('create trigger rm_stamp_iu after insert or delete on public.%I for each row execute function public.rm_stamp_bump()', t);
    execute format('create trigger rm_stamp_u after update on public.%I for each row when (old.* is distinct from new.*) execute function public.rm_stamp_bump()', t);
  end loop; end $$;
create or replace function public.rm_stamp_get() returns bigint language sql stable security definer set search_path = public as $$ select n from rm_stamp where id = 1 $$;
revoke all on function public.rm_stamp_get() from public;
grant execute on function public.rm_stamp_get() to anon, authenticated;
-- 2. A short shared cache for paid Reddit look-ups (only the server functions read and write it)
create table if not exists public.api_cache (k text primary key, v jsonb not null, at timestamptz not null default now());
alter table public.api_cache enable row level security;
create index if not exists api_cache_at on public.api_cache(at);
select 'change counter and api cache ready' as done;
