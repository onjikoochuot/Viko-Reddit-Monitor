-- 38_update.sql  Accountability partner: targets per week, per month or a total (campaign); weekly report on the client page;
-- a plan can be trashed. Adds only, removes nothing. Safe to run more than once.
alter table public.acc_targets add column if not exists period text not null default 'week';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'acc_targets_period_chk') then
    alter table public.acc_targets add constraint acc_targets_period_chk check (period in ('week','month','total')); end if;
end $$;

-- admins and managers may throw a plan away (the brand tasks stay; only the plan goes)
drop policy if exists accp_del on public.acc_plans; create policy accp_del on public.acc_plans for delete using (is_staff());

-- the client page: the brand's targets for its weekly report (no buffer or internal codes). Hidden when the setting client_targets is false.
create or replace function public.client_targets(tok text, bid uuid default null) returns jsonb language sql stable security definer set search_path = public as $$
  select case when coalesce((select v::text from acc_settings where k = 'client_targets'), 'true') = 'false' then null else
    (select to_jsonb(x) from (
       select t.brand_id, t.period, t.posts, t.cpp_min, t.cpp_max, t.comments, t.replies, t.week_start, t.days, t.start_on, t.end_on, t.updated_at
         from acc_targets t join brands b on b.id = t.brand_id left join clients c on c.id = b.client_id
        where t."on" and b.trashed_at is null and coalesce(tok,'') <> ''
          and (b.client_token = tok or (c.token = tok and t.brand_id = bid))
          and (bid is null or t.brand_id = bid)
        limit 1) x) end
$$;
revoke all on function public.client_targets(text, uuid) from public;
grant execute on function public.client_targets(text, uuid) to anon, authenticated;

insert into public.acc_settings(k, v) values ('client_targets', 'true') on conflict (k) do nothing;
select 'periods, client targets, plan trash ready' as done;
