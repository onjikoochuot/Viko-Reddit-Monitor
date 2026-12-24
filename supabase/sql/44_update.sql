-- 44_update.sql  Much less data per refresh. Adds only. Safe to run more than once.
-- The change counter (39) says THAT something changed. This also remembers WHICH tasks and pieces changed, so an admin's open page
-- downloads only those rows instead of every task and piece. Every bump locks the one rm_stamp row, so numbers follow commit order
-- and no change can be missed.
create table if not exists public.rm_changes (t text not null, id uuid not null, n bigint not null, primary key (t, id));
create index if not exists rm_changes_n on public.rm_changes(n);
alter table public.rm_changes enable row level security;
revoke all on public.rm_changes from anon, authenticated;
create or replace function public.rm_stamp_bump() returns trigger language plpgsql security definer set search_path = public as $$
declare v bigint; i uuid;
begin
  update rm_stamp set n = n + 1, at = now() where id = 1 returning n into v;
  if tg_table_name in ('tasks', 'pieces') and v is not null then
    if tg_op = 'DELETE' then i := old.id; else i := new.id; end if;
    insert into rm_changes(t, id, n) values (tg_table_name, i, v) on conflict (t, id) do update set n = excluded.n;
  end if;
  return null;
end $$;
revoke all on function public.rm_stamp_bump() from public, anon, authenticated;
-- Admins only (they see every row, so a changed row never becomes hidden or visible without a change being listed here).
create or replace function public.rm_changes_get(since bigint) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v bigint; c int;
begin
  if not coalesce(is_admin(), false) then return null; end if;
  select n into v from rm_stamp where id = 1;
  if since is null or since > v then return jsonb_build_object('n', v, 'full', true); end if;
  select count(*) into c from rm_changes where n > since;
  if c > 400 then return jsonb_build_object('n', v, 'full', true); end if;
  return jsonb_build_object('n', v, 'full', false,
    'tasks', (select coalesce(jsonb_agg(id), '[]'::jsonb) from rm_changes where n > since and t = 'tasks'),
    'pieces', (select coalesce(jsonb_agg(id), '[]'::jsonb) from rm_changes where n > since and t = 'pieces'));
end $$;
revoke all on function public.rm_changes_get(bigint) from public, anon;
grant execute on function public.rm_changes_get(bigint) to authenticated;
select 'light refresh ready' as done;
