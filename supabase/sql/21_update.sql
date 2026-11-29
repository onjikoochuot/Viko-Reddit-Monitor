-- Update 21: Reddit work gets its own brand list.
-- A brand made inside Reddit work stays there ("only") until you press "Connect to Brands page" ("linked").
-- Safe to run twice.
alter table brands add column if not exists rw_state text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'brands_rw_state_chk') then
    alter table brands add constraint brands_rw_state_chk check (rw_state is null or rw_state in ('only','linked'));
  end if;
end $$;

-- Brands you already used in Reddit work stay on both sides (linked)
update brands b set rw_state = 'linked'
where b.rw_state is null
  and ( exists (select 1 from brand_profiles p where p.brand_id = b.id)
     or exists (select 1 from reddit_drafts d where d.brand_id = b.id)
     or exists (select 1 from find_jobs j where j.brand_id = b.id) );

-- A Reddit-only brand cannot go live or be given to a client or the team until it is connected
create or replace function brands_rw_guard() returns trigger language plpgsql as $$
begin
  if new.rw_state = 'only' then
    if new.status = 'live' then
      raise exception 'Connect this brand to the Brands page before it goes live.';
    end if;
    new.access := 'admin';
    new.assignee := null;
  end if;
  return new;
end $$;

drop trigger if exists brands_rw_guard on brands;
create trigger brands_rw_guard before insert or update on brands
  for each row execute function brands_rw_guard();
