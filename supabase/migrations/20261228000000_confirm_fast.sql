-- Links that need the page itself opened are done within a few minutes (was 10), also live ones the data feed was not sure about.
-- confirm_at in the past = please open the page. Old leftovers on finished links are cleared first.
update pieces set confirm_at = null where status in ('live','removed') and confirm_at is not null;
create or replace function public.report_wake_tick() returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if exists (select 1 from report_jobs where status = 'pending' and created_at < now() - interval '1 minute')
     or exists (select 1 from find_jobs where status = 'pending' and created_at < now() - interval '1 minute') then
    perform report_wake_now(180);
  elsif exists (select 1 from pieces p join brands b on b.id = p.brand_id
                 where p.url is not null and p.published_at is not null and b.paused_at is null and b.trashed_at is null
                   and ((p.status = 'checking' and p.confirm_at is null) or (p.status in ('checking','live','removed') and p.confirm_at < now()))) then
    perform report_wake_now(180);
  end if;
end $function$;
