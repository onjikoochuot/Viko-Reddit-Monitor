-- 34_update.sql  Conclusive checks and faster starts.  (safe to run more than once; adds only, removes nothing)

-- 1 ------------------------------------------------------------------------------------------------
-- When a link is "Being confirmed", GitHub opens the link as a logged-out visitor (a "page check") and saves the answer.
-- confirm_at = not before this time again (2 hours after a try that Reddit would not show).
alter table pieces add column if not exists confirm_at timestamptz;
create index if not exists pieces_confirm on pieces (status, confirm_at) where status = 'checking';

-- 2 ------------------------------------------------------------------------------------------------
-- The wake-up also covers links waiting for a page check (at most every 10 minutes), not only reports and searches.
create or replace function report_wake_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from report_jobs where status = 'pending' and created_at < now() - interval '1 minute')
     or exists (select 1 from find_jobs where status = 'pending' and created_at < now() - interval '1 minute') then
    perform report_wake_now(180);
  elsif exists (select 1 from pieces p join brands b on b.id = p.brand_id
                 where p.status = 'checking' and p.url is not null and b.paused_at is null and b.trashed_at is null
                   and (p.confirm_at is null or p.confirm_at < now())) then
    perform report_wake_now(600);
  end if;
end $$;
revoke all on function report_wake_tick() from public, anon, authenticated;

-- 3 ------------------------------------------------------------------------------------------------
-- A client whose brands are all paused is paused too; resuming one of its brands resumes the client.
create or replace function brand_pause_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid := coalesce(new.client_id, old.client_id);
begin
  if cid is null then return new; end if;
  if new.paused_at is not null and (old.paused_at is null) then
    if not exists (select 1 from brands b where b.client_id = cid and b.trashed_at is null and b.paused_at is null and b.id <> new.id) then
      update clients set paused_at = now(), paused_reason = coalesce(paused_reason, 'All its brands are paused')
       where id = cid and paused_at is null;
    end if;
  elsif new.paused_at is null and old.paused_at is not null then
    update clients set paused_at = null, paused_reason = null, resume_on = null where id = cid and paused_at is not null;
  end if;
  return new;
end $$;
drop trigger if exists brand_pause_sync on brands;
create trigger brand_pause_sync after update of paused_at on brands for each row execute function brand_pause_sync();
