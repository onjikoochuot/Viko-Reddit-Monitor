-- 31_update.sql  Reports that show their progress and fix themselves.  (safe to run more than once; adds only, removes nothing)

-- 1 ------------------------------------------------------------------------------------------------
-- What the worker is doing right now (shown live in the app), a "still working" signal, how often it was restarted,
-- a part-way PDF that can be downloaded at any time, the totals, and which brand and dates the report is for.
alter table report_jobs add column if not exists stage text;
alter table report_jobs add column if not exists detail text;
alter table report_jobs add column if not exists heartbeat_at timestamptz;
alter table report_jobs add column if not exists attempts int not null default 0;
alter table report_jobs add column if not exists partial_path text;
alter table report_jobs add column if not exists stats jsonb;
alter table report_jobs add column if not exists brand_id uuid;
alter table report_jobs add column if not exists date_from date;
alter table report_jobs add column if not exists date_to date;

-- 2 ------------------------------------------------------------------------------------------------
-- Every 5 minutes:
--  a) a report whose worker stopped answering (no "still working" signal for 15 minutes; 45 for older workers that do
--     not send it) is started again, up to 3 tries; after that it stops with a clear note (a part-way PDF stays ready);
--  b) a report waiting for your computer (Keep_running) rings the bell after 2 hours; after 6 hours GitHub tries the
--     report again itself (up to 3 tries, only for reports from the last 7 days); older ones stop waiting with a note.
create or replace function report_heal() returns void
language plpgsql security definer set search_path = public as $$
declare n int; t text;
begin
  update report_jobs set status = 'pending', attempts = attempts + 1, stage = 'waiting',
         detail = 'Restarted automatically: the worker stopped answering',
         note = 'Restarted automatically (try ' || (attempts + 2) || ' of 3) because the worker stopped answering.'
   where status = 'running' and attempts < 2
     and coalesce(heartbeat_at, started_at, created_at) < now() - case when heartbeat_at is null then interval '45 minutes' else interval '15 minutes' end;
  update report_jobs set status = 'failed', stage = 'failed', finished_at = now(),
         note = 'Stopped: the worker stopped answering 3 times. ' || case when partial_path is not null then 'A part-way copy is ready to download. ' else '' end || 'Press Try again.'
   where status = 'running' and attempts >= 2
     and coalesce(heartbeat_at, started_at, created_at) < now() - case when heartbeat_at is null then interval '45 minutes' else interval '15 minutes' end;

  select count(*), string_agg(coalesce(title, 'report'), ', ') into n, t
    from (select title from report_jobs where retry_local and status <> 'paused' and coalesce(finished_at, created_at) < now() - interval '2 hours' limit 5) x;
  if n > 0 then
    perform rm_alert('reports_pc', 'warning', n || ' report' || case when n = 1 then ' is' else 's are' end || ' waiting for your computer',
      'Reports: ' || t || '. GitHub could not capture some items. Open Keep_running on your computer (Downloads > reports_local > Keep_running.bat) so it can add them. If it stays closed, GitHub tries again by itself after 6 hours. What is ready can already be downloaded.');
  else perform rm_alert_ok('reports_pc'); end if;

  update report_jobs set status = 'pending', retry_local = false, attempts = attempts + 1, stage = 'waiting',
         detail = 'Trying again on GitHub', note = 'Your computer did not take it, so GitHub is trying again (try ' || (attempts + 2) || ' of 3).'
   where retry_local and status in ('done', 'failed') and attempts < 2
     and coalesce(finished_at, created_at) < now() - interval '6 hours' and created_at > now() - interval '7 days';
  update report_jobs set retry_local = false,
         note = coalesce(note || ' ', '') || 'Not finished by your computer, so this version is final. Press Make again to try once more.'
   where retry_local and status in ('done', 'failed')
     and coalesce(finished_at, created_at) < now() - interval '6 hours' and (attempts >= 2 or created_at <= now() - interval '7 days');
end $$;
revoke all on function report_heal() from public, anon, authenticated;
do $$ begin perform cron.unschedule('report-heal'); exception when others then null; end $$;
select cron.schedule('report-heal', '*/5 * * * *', 'select report_heal()');

-- 3 ------------------------------------------------------------------------------------------------
-- The client page paired a comment with its task's post even when the comment sits under a different thread.
-- Now a comment's post is the one in its own link (the task's post only when it is the same thread, or for a short link).
-- (Applied as migration reports_31b_client_brand_own_post; see the live database for the full function.)
