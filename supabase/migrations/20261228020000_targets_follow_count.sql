-- One number for posts, comments and replies together ("7 a week, any kind").
alter table public.acc_targets add column if not exists any_kind boolean not null default false;
-- A target that follows the brand's own count: a total starts where the count stands now; a weekly or monthly target
-- keeps the day the counting began, so earlier weeks keep their target in the history.
create or replace function public.acc_start_of(t acc_targets) returns date language sql stable security definer set search_path to 'public' as $function$
  with b as (select id, name, created_at from brands where id = t.brand_id),
  rnd as (select ((case when t.period = 'total' then cn_from(rule) else (rule->>'from')::timestamptz end) at time zone 'Africa/Nairobi')::date d from learned_rules where kind = 'round' and key = t.brand_id::text and rule ? 'from' limit 1),
  rep as (select (max(created_at) at time zone 'Africa/Nairobi')::date d from report_jobs where brand_name = (select name from b))
  select case t.start_mode
    when 'brand' then coalesce((select d from rnd), (select (created_at at time zone 'Africa/Nairobi')::date from b), t.start_on)
    when 'report' then coalesce((select d from rep), (select d from rnd), t.start_on, (select (created_at at time zone 'Africa/Nairobi')::date from b))
    else t.start_on end
$function$;
-- the exact moment the present count began; null when only the day matters
create or replace function public.acc_start_at(t acc_targets) returns timestamptz language sql stable security definer set search_path to 'public' as $function$
  select case t.start_mode
    when 'brand' then (select cn_from(rule) from learned_rules where kind = 'round' and key = t.brand_id::text and rule ? 'from' limit 1)
    when 'report' then (select max(r.created_at) from report_jobs r join brands b on b.name = r.brand_name where b.id = t.brand_id) end
$function$;
revoke execute on function public.acc_start_at(acc_targets) from public, anon, authenticated;
do $do$
declare d text := pg_get_functiondef('public.acc_data'::regproc); n text;
begin
  n := replace(d, $a$'start_on', public.acc_start_of(t))$a$, $a$'start_on', public.acc_start_of(t), 'start_at', public.acc_start_at(t))$a$);
  -- a total can run for longer than 70 days: its work is read from its own start
  n := replace(n, $a$or p.published_at > since)),$a$, $a$or p.published_at > since
                 or p.published_at >= (select s.d from (select x.brand_id, public.acc_start_of(x) d from acc_targets x where x.period = 'total' offset 0) s where s.brand_id = p.brand_id))),$a$);
  if n = d or position('acc_start_at' in n) = 0 or position('offset 0' in n) = 0 then raise exception 'acc_data was not changed'; end if;
  execute n;
end $do$;
