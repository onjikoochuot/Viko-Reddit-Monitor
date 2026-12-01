-- 32_update.sql  Pause brands and clients (without trashing them).  (safe to run more than once; adds only, removes nothing)

-- 1 ------------------------------------------------------------------------------------------------
-- Paused since when, why, and an optional "resume on" date. paused_with_client = the brand was paused because its client was.
alter table brands  add column if not exists paused_at timestamptz;
alter table brands  add column if not exists paused_reason text;
alter table brands  add column if not exists resume_on date;
alter table brands  add column if not exists paused_with_client boolean not null default false;
alter table clients add column if not exists paused_at timestamptz;
alter table clients add column if not exists paused_reason text;
alter table clients add column if not exists resume_on date;

-- 2 ------------------------------------------------------------------------------------------------
-- The client's own page: says politely that work is paused (the work itself is still shown).
create or replace function public.client_portal(tok text)
 returns json language sql security definer set search_path to 'public'
as $function$
  select json_build_object('client', c.name, 'paused', c.paused_at is not null, 'resume_on', c.resume_on, 'brands', coalesce((
    select json_agg(json_build_object('id', b.id, 'name', b.name, 'paused', b.paused_at is not null, 'resume_on', b.resume_on,
      'live',    (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'live'),
      'pending', (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'checking'),
      'todo',    (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'todo'),
      'removed', (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'removed')) order by b.name)
    from brands b where b.client_id = c.id and b.status = 'live' and b.trashed_at is null), '[]'::json))
  from clients c where c.token = tok
$function$;

-- 3 ------------------------------------------------------------------------------------------------
-- "Resume on" reminders through the bell (every hour; cleared when resumed). Nairobi dates.
create or replace function public.pause_remind() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Africa/Nairobi')::date;
begin
  for r in select 'b' k, id, name, resume_on from brands where paused_at is not null and trashed_at is null and not paused_with_client and resume_on is not null and resume_on <= today
           union all select 'c', id, name, resume_on from clients where paused_at is not null and resume_on is not null and resume_on <= today loop
    perform rm_alert('resume_' || r.k || '_' || r.id, 'warning', 'Time to resume ' || case when r.k = 'c' then 'client ' else '' end || r.name,
      'You planned to resume it on ' || to_char(r.resume_on, 'DD Mon YYYY') || '. Open Paused in the side menu and press Resume (or change the date).');
  end loop;
  update rm_alerts a set resolved_at = now(), resolved_by = 'resumed'
   where a.resolved_at is null and a.key like 'resume\_%'
     and not exists (select 1 from brands b where 'resume_b_' || b.id = a.key and b.paused_at is not null and b.resume_on <= today)
     and not exists (select 1 from clients c where 'resume_c_' || c.id = a.key and c.paused_at is not null and c.resume_on <= today);
end $$;
revoke all on function public.pause_remind() from public, anon, authenticated;
do $$ begin perform cron.unschedule('pause-remind'); exception when others then null; end $$;
select cron.schedule('pause-remind', '11 * * * *', 'select public.pause_remind()');

-- 4 ------------------------------------------------------------------------------------------------
-- Health alerts leave paused brands out (their links are not checked while paused, on purpose).
create or replace function public.rm_health() returns void
language plpgsql security definer set search_path to 'public'
as $function$
declare n int; t text;
begin
  select count(*) into n from pieces p join brands b on b.id = p.brand_id
   where p.url is not null and p.status <> 'todo' and b.paused_at is null and p.next_check < now() - interval '3 hours';
  if n >= 20 then perform rm_alert('checker_stalled','problem','Live checks are falling behind', n || ' links should have been checked more than 3 hours ago. The checker may have stopped, the daily limit may be used up, or the AnyAPI wallet may be empty.');
  else perform rm_alert_ok('checker_stalled'); end if;

  select count(*), string_agg(coalesce(title,'report'), ', ') into n, t from (select title from report_jobs where status='failed' and coalesce(finished_at, created_at) > now() - interval '24 hours' limit 5) x;
  if n > 0 then perform rm_alert('reports_failed','problem', n || ' report' || case when n=1 then '' else 's' end || ' could not be made today', 'Reports: ' || t || '. Open Make reports and press Try again, or read the reason under each report.');
  else perform rm_alert_ok('reports_failed'); end if;

  select count(*) into n from report_jobs where status = 'pending' and created_at < now() - interval '40 minutes';
  if n > 0 then perform rm_alert('reports_stuck','problem', n || ' report' || case when n=1 then ' is' else 's are' end || ' waiting for more than 40 minutes', 'The report maker on GitHub has not picked them up. Check GitHub Actions, or open the Keep_running window on your computer.');
  else perform rm_alert_ok('reports_stuck'); end if;

  begin
    select count(*), string_agg(distinct j.jobname, ', ') into n, t from cron.job_run_details d join cron.job j on j.jobid = d.jobid where d.status = 'failed' and d.start_time > now() - interval '1 hour';
    if n >= 3 then perform rm_alert('cron_failed','problem','Background timers are failing', 'Failing in the last hour: ' || t || ' (' || n || ' times).');
    else perform rm_alert_ok('cron_failed'); end if;
  exception when others then null; end;
end $function$;
