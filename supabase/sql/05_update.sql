-- Reddit Monitor: UPDATE 5 (run once, after updates 1 to 4)
-- Adds: pause and resume a team member's access, and automatic deletion of expelled people after 24 hours.
-- Supabase: SQL Editor > New snippet > paste everything > Run.

-- 1. A new status: paused (they stay in the system but cannot see or do anything until you resume them)
alter table profiles drop constraint if exists profiles_status_check;
alter table profiles add constraint profiles_status_check check (status in ('pending','active','paused','blocked'));

-- 2. Remember when someone was expelled or rejected
alter table profiles add column if not exists blocked_at timestamptz;
update profiles set blocked_at = now() where status = 'blocked' and blocked_at is null;

create or replace function profiles_blocked_at() returns trigger
language plpgsql as $$
begin
  if new.status = 'blocked' and old.status is distinct from 'blocked' then new.blocked_at := now();
  elsif new.status <> 'blocked' then new.blocked_at := null; end if;
  return new;
end $$;
drop trigger if exists profiles_blocked_at_t on profiles;
create trigger profiles_blocked_at_t before update of status on profiles for each row execute function profiles_blocked_at();

-- 3. Delete expelled accounts 24 hours after they were expelled (their published work stays, just without a name on it)
create or replace function purge_expelled() returns int
language plpgsql security definer set search_path = public, auth as $$
declare n int;
begin
  with d as (
    delete from auth.users u using profiles p
    where p.id = u.id and p.status = 'blocked' and p.blocked_at < now() - interval '24 hours'
    returning u.id
  ) select count(*) into n from d;
  return n;
end $$;

-- 4. Run the clean-up every hour
do $$ begin perform cron.unschedule('purge-expelled'); exception when others then null; end $$;
select cron.schedule('purge-expelled', '0 * * * *', 'select purge_expelled()');
