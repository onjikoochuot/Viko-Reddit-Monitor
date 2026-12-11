-- 41: planner alerts reach admins only (managers only when the owner turns it on); team members never see them.
-- Only adds a function and tightens two read/update rules; no data is removed.
create or replace function acc_alerts_ok() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(is_admin(), false)
      or (coalesce(is_staff(), false) and coalesce((select v = 'true'::jsonb from acc_settings where k = 'alerts_managers'), false))
$$;
grant execute on function acc_alerts_ok() to authenticated;

drop policy if exists rma_read on rm_alerts;
create policy rma_read on rm_alerts for select using (is_staff() and (key not like 'acc\_%' or acc_alerts_ok()));
drop policy if exists rma_upd on rm_alerts;
create policy rma_upd on rm_alerts for update using (is_staff() and (key not like 'acc\_%' or acc_alerts_ok()));
drop policy if exists accl_read on acc_alert_log;
create policy accl_read on acc_alert_log for select using (acc_alerts_ok());
