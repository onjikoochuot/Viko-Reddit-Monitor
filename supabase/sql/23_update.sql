-- Reddit Monitor: update 23. Safe to run more than once. Run it in Supabase > SQL Editor.
--
-- 1. Expelled people are really deleted 24 hours later (one stuck account no longer blocks all the others),
--    and the page can also run the clean-up itself.
-- 2. An admin can delete an expelled or rejected person straight away.
-- 3. Team members can ask for a fresh check of their own published work, and correct a wrong link.

-- 1 ---------------------------------------------------------------------------------------------
create or replace function purge_expelled() returns int
language plpgsql security definer set search_path = public, auth as $$
declare r record; n int := 0;
begin
  for r in select p.id from profiles p where p.status = 'blocked' and p.blocked_at < now() - interval '24 hours' loop
    begin
      delete from auth.users where id = r.id;
      delete from profiles where id = r.id;   -- in case the account was already gone from auth
      n := n + 1;
    exception when others then
      raise warning 'purge_expelled: could not delete %: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end $$;
revoke all on function purge_expelled() from public, anon;
grant execute on function purge_expelled() to authenticated;

do $$ begin perform cron.unschedule('purge-expelled'); exception when others then null; end $$;
do $$ begin perform cron.schedule('purge-expelled', '7 * * * *', 'select purge_expelled()');
exception when others then raise notice 'pg_cron is not switched on; the page runs the clean-up when an admin opens Team.'; end $$;

-- 2 ---------------------------------------------------------------------------------------------
create or replace function delete_member(uid uuid) returns text
language plpgsql security definer set search_path = public, auth as $$
declare p profiles;
begin
  if not is_admin() then raise exception 'Only an admin can delete people.'; end if;
  if uid = auth.uid() then raise exception 'You cannot delete yourself.'; end if;
  select * into p from profiles where id = uid;
  if p.id is null then return 'already gone'; end if;
  if p.status not in ('blocked', 'pending') then raise exception 'Expel this person first, then delete them.'; end if;
  delete from auth.users where id = uid;
  delete from profiles where id = uid;
  return 'deleted';
end $$;
revoke all on function delete_member(uuid) from public, anon;
grant execute on function delete_member(uuid) to authenticated;

-- 3 ---------------------------------------------------------------------------------------------
create or replace function member_check_now(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if p.id is null or not (is_admin() or member_task(p.task_id)) then raise exception 'You are not allowed to do that'; end if;
  if p.url is null then raise exception 'This item has not been published yet.'; end if;
  update pieces set next_check = now() where id = pid;
end $$;
grant execute on function member_check_now(uuid) to authenticated;

create or replace function member_fix_link(pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces; v text := btrim(coalesce(u, ''));
begin
  select * into p from pieces where id = pid;
  if p.id is null or not (is_admin() or member_task(p.task_id)) then raise exception 'You are not allowed to do that'; end if;
  if p.url is null then raise exception 'Use Done to add the first link.'; end if;
  v := split_part(split_part(v, '?', 1), '#', 1);
  v := regexp_replace(v, '^https?://(old\.|new\.|np\.|m\.)?reddit\.com', 'https://www.reddit.com', 'i');
  if v !~* '^https://(www\.)?reddit\.com/r/\w+/(comments/\w+|s/\w+)' then raise exception 'That is not a Reddit post or comment link.'; end if;
  if v !~ '/$' then v := v || '/'; end if;
  if p.kind = 'comment' and v !~* '/s/' and v !~* '/comments/\w+/[^/]*/\w+/$' then
    raise exception 'This is a comment, so the link must be the link to the comment itself (Share > Copy link on the comment).';
  end if;
  update pieces set url = v, status = 'checking', stage = 0, next_check = now(),
         hist = coalesce(hist, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', (extract(epoch from now()) * 1000)::bigint, 's', 'checking', 'm', 'link changed by the team member'))
   where id = pid;
end $$;
grant execute on function member_fix_link(uuid, text) to authenticated;

-- 4 ---------------------------------------------------------------------------------------------
-- Deleted Reddit work drafts and searches go to Trash too, and are emptied with everything else.
alter table reddit_drafts add column if not exists trashed_at timestamptz;
alter table find_jobs add column if not exists trashed_at timestamptz;
create or replace function purge_trash() returns json
language plpgsql security definer set search_path = public as $$
declare d int := greatest(setting_int('trash_days', 40), 40); nt int; nb int; nd int; nj int;
begin
  with x as (delete from tasks where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nt from x;
  with x as (delete from brands where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nb from x;
  with x as (delete from reddit_drafts where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nd from x;
  with x as (delete from find_jobs where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nj from x;
  return json_build_object('tasks', nt, 'brands', nb, 'drafts', nd, 'searches', nj);
end $$;

-- 5 ---------------------------------------------------------------------------------------------
-- Reports can be paused (Make reports > Pause / Resume / Restart / Stop).
alter table report_jobs drop constraint if exists report_jobs_status_check;
alter table report_jobs add constraint report_jobs_status_check check (status in ('pending','running','done','failed','paused'));
