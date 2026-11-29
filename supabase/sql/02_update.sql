-- Reddit Monitor: UPDATE 2 (run once). Lets the logged-in browser checker read and save checks.
-- Supabase: SQL Editor > New snippet > paste everything > Run.

-- 1. Stop the server checker (Reddit blocks it). Safe to run even if already stopped.
do $$ begin perform cron.unschedule('reddit-checker'); exception when others then null; end $$;

-- 2. Secret key that only your checker script knows
create table if not exists app_secret (k text primary key, v text not null);
alter table app_secret enable row level security;
insert into app_secret values ('checker', 'd36d572a50d12bf3407a1d7cde4139de') on conflict (k) do update set v = excluded.v;

-- 3. What is due for checking
create or replace function checker_due(k text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if k is distinct from (select v from app_secret where app_secret.k = 'checker') then raise exception 'no'; end if;
  return coalesce((select json_agg(json_build_object('id', id, 'url', url, 'kind', kind))
    from (select id, url, kind from pieces
          where url is not null and status in ('checking','live') and next_check <= now()
          order by next_check limit 15) x), '[]'::json);
end $$;

-- 4. Save one result (same schedule as before: 1 min, 30 min, 1 h, 8 h, then every 24 h)
create or replace function checker_report(k text, pid uuid, st text, sc int, rp int, ttl text, msg text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces; stg int; offs int[] := array[1,30,60,480]; nowms bigint := (extract(epoch from now())*1000)::bigint;
begin
  if k is distinct from (select v from app_secret where app_secret.k = 'checker') then raise exception 'no'; end if;
  select * into p from pieces where id = pid;
  if p.id is null or p.status not in ('checking','live') then return; end if;
  if st = 'error' then
    update pieces set last_check = now(), next_check = now() + interval '10 minutes',
      hist = (coalesce(hist,'[]'::jsonb) || jsonb_build_object('t', nowms, 's', 'error', 'm', left(coalesce(msg,''), 60)))
    where id = pid;
  elsif st in ('live','removed') then
    stg := p.stage + 1;
    update pieces set status = st, stage = stg, last_check = now(),
      score = coalesce(sc, score), replies = coalesce(rp, replies), title = coalesce(ttl, title),
      hist = (coalesce(hist,'[]'::jsonb) || jsonb_build_object('t', nowms, 's', st)),
      next_check = case when st = 'removed' then null
                        when stg < 4 then p.published_at + (offs[stg+1] || ' minutes')::interval
                        else now() + interval '1 day' end
    where id = pid;
  end if;
end $$;

grant execute on function checker_due(text), checker_report(text, uuid, text, int, int, text, text) to anon, authenticated;
