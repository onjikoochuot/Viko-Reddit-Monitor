-- Update 24: reports start straight away
-- Until now the report worker on GitHub only woke up on GitHub's own timer, which is often
-- 10 to 60 minutes late. This makes the database wake the worker the moment a report is
-- requested, restarted or resumed, and nudge it again every minute while one is still waiting.
-- Safe to run more than once.

create extension if not exists pg_net;

create table if not exists report_wake (
  id int primary key default 1 check (id = 1),
  last_at timestamptz,
  last_req bigint
);
alter table report_wake enable row level security;   -- nobody reads it from the website
insert into report_wake (id) values (1) on conflict (id) do nothing;

-- Wakes the GitHub worker. Does nothing if the GitHub key was not saved yet,
-- and never wakes it more than once in "gap" seconds.
create or replace function report_wake_now(gap int default 20) returns text
language plpgsql security definer set search_path = public as $$
declare
  tok text; repo text; br text; wf text; rid bigint; la timestamptz;
begin
  select v into tok from app_secret where k = 'github_token';
  if tok is null or tok = '' then return 'no key'; end if;
  select last_at into la from report_wake where id = 1;
  if la is not null and la > now() - make_interval(secs => gap) then return 'just woken'; end if;
  select coalesce((select v from app_secret where k = 'github_repo'), 'onjikoochuot/Viko-Reddit-Monitor') into repo;
  select coalesce((select v from app_secret where k = 'github_branch'), 'main') into br;
  select coalesce((select v from app_secret where k = 'github_workflow'), 'reports.yml') into wf;
  select net.http_post(
    url := 'https://api.github.com/repos/' || repo || '/actions/workflows/' || wf || '/dispatches',
    body := jsonb_build_object('ref', br),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || tok,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'viko-reddit-monitor',
      'Content-Type', 'application/json')
  ) into rid;
  update report_wake set last_at = now(), last_req = rid where id = 1;
  return 'woken';
exception when others then
  return 'could not wake: ' || sqlerrm;   -- never stop a report from being saved
end $$;
revoke all on function report_wake_now(int) from public, anon, authenticated;

-- 1) The moment a report starts waiting, wake the worker.
create or replace function report_wake_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    perform report_wake_now(20);
  end if;
  return new;
end $$;
drop trigger if exists report_wake_t on report_jobs;
create trigger report_wake_t after insert or update of status on report_jobs
  for each row execute function report_wake_trg();

-- 2) Safety net: every minute, if something has been waiting for over a minute, wake it again.
create or replace function report_wake_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from report_jobs where status = 'pending' and created_at < now() - interval '1 minute')
     or exists (select 1 from find_jobs where status = 'pending' and created_at < now() - interval '1 minute') then
    -- at most every 3 minutes, so a worker that is already starting is not woken twice
    perform report_wake_now(180);
  end if;
end $$;
revoke all on function report_wake_tick() from public, anon, authenticated;
do $$ begin perform cron.unschedule('report-wake'); exception when others then null; end $$;
select cron.schedule('report-wake', '* * * * *', 'select report_wake_tick()');

-- Saving the GitHub key (you run this once, in the SQL editor).
create or replace function report_wake_setup(key text, branch text default null) returns text
language plpgsql security definer set search_path = public as $$
begin
  if key is null or length(trim(key)) < 20 then return 'That does not look like a GitHub key. Copy the whole key and try again.'; end if;
  insert into app_secret values ('github_token', trim(key)) on conflict (k) do update set v = excluded.v;
  if branch is not null and trim(branch) <> '' then
    insert into app_secret values ('github_branch', trim(branch)) on conflict (k) do update set v = excluded.v;
  end if;
  update report_wake set last_at = null where id = 1;
  perform report_wake_now(0);
  return 'Key saved and a test wake-up was sent. Wait 10 seconds, then run:  select report_wake_result();';
end $$;
revoke all on function report_wake_setup(text, text) from public, anon, authenticated;

-- Tells you in plain words whether the last wake-up reached GitHub.
create or replace function report_wake_result() returns text
language plpgsql security definer set search_path = public as $$
declare rid bigint; sc int; tmo boolean; err text; body text;
begin
  if not exists (select 1 from app_secret where k = 'github_token') then return 'No GitHub key saved yet. Run report_wake_setup first.'; end if;
  select last_req into rid from report_wake where id = 1;
  if rid is null then return 'No wake-up has been sent yet.'; end if;
  select status_code, timed_out, error_msg, left(content::text, 160) into sc, tmo, err, body from net._http_response where id = rid;
  if not found then return 'No answer yet. Wait 10 seconds and run this again.'; end if;
  if sc = 204 then return 'WORKING. GitHub accepted the wake-up. Reports now start right away.'; end if;
  if sc = 401 then return 'GitHub says the key is wrong or expired. Make a new key and run report_wake_setup again.'; end if;
  if sc = 403 then return 'The key is missing a permission. It needs "Actions: Read and write" for Viko-Reddit-Monitor.'; end if;
  if sc = 404 then return 'GitHub could not find the repository or reports.yml with this key. The key must be given access to Viko-Reddit-Monitor.'; end if;
  if sc = 422 then return 'The branch name is wrong. If your branch is called master, run:  select report_wake_setup(''YOUR KEY'', ''master'');';  end if;
  if tmo then return 'GitHub did not answer in time. Run report_wake_setup again.'; end if;
  return 'Unexpected answer from GitHub (' || coalesce(sc::text, 'none') || '): ' || coalesce(err, body, '');
end $$;
revoke all on function report_wake_result() from public, anon, authenticated;
