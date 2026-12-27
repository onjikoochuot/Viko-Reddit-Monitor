-- "Counting" on the brand page: from, and optionally "start again every N days". The database works out where the count stands now,
-- the same way as cnAt() in index.html, so targets that follow the brand's own count move with it.
create or replace function public.cn_from(r jsonb) returns timestamptz language sql stable set search_path to 'public' as $$
  select case when coalesce((r->>'every')::int, 0) <= 0 or r->>'next' is null or now() < (r->>'next')::timestamptz then (r->>'from')::timestamptz
    else (r->>'next')::timestamptz + make_interval(secs => floor(extract(epoch from now() - (r->>'next')::timestamptz) / ((r->>'every')::int * 86400)) * (r->>'every')::int * 86400) end
$$;
create or replace function public.acc_start_of(t acc_targets) returns date language sql stable security definer set search_path to 'public' as $function$
  with b as (select id, name, created_at from brands where id = t.brand_id),
  rnd as (select (cn_from(rule) at time zone 'Africa/Nairobi')::date d from learned_rules where kind = 'round' and key = t.brand_id::text and rule ? 'from' limit 1),
  rep as (select (max(created_at) at time zone 'Africa/Nairobi')::date d from report_jobs where brand_name = (select name from b))
  select case t.start_mode
    when 'brand' then coalesce((select d from rnd), (select (created_at at time zone 'Africa/Nairobi')::date from b), t.start_on)
    when 'report' then coalesce((select d from rep), (select d from rnd), t.start_on, (select (created_at at time zone 'Africa/Nairobi')::date from b))
    else t.start_on end
$function$;
