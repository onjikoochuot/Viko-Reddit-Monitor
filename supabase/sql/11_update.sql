-- Update 11: lets two checkers run at the same time without clashing.
-- When a checker asks for work, each link it receives is reserved for 3 minutes,
-- so a second checker (or an overlapping run) is never given the same link.
-- If a checker crashes, the link comes back after 3 minutes. Safe to run more than once.
create or replace function checker_due(k text) returns json
language plpgsql security definer set search_path = public as $$
declare r json;
begin
  if k is distinct from (select v from app_secret where app_secret.k = 'checker') then raise exception 'no'; end if;
  with c as (
    select pc.id from pieces pc
     where pc.url is not null and pc.status in ('checking','live') and pc.next_check <= now()
       and exists (select 1 from tasks t join brands b on b.id = t.brand_id
                    where t.id = pc.task_id and t.trashed_at is null and b.trashed_at is null)
     order by pc.next_check limit 15
       for update of pc skip locked),
  u as (
    update pieces p set next_check = now() + interval '3 minutes'
      from c where p.id = c.id
    returning p.id, p.url, p.kind, c.id as cid)
  select coalesce(json_agg(json_build_object('id', id, 'url', url, 'kind', kind)), '[]'::json) into r from u;
  return r;
end $$;
grant execute on function checker_due(text) to anon, authenticated;
