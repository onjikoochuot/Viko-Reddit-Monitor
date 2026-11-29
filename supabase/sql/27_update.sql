-- Update 27: two tracked links that lead to the same Reddit post or comment are merged automatically.
-- The LATEST one is always kept (the one published most recently; if they are equal, the one saved last).
-- It works for everyone (admin, managers, team members, the background checker), the moment a link is
-- saved or a short link is opened and replaced by its full link. Removed copies are kept in
-- dup_removed for 60 days, just in case. Safe to run more than once.

create table if not exists dup_removed (
  id bigserial primary key,
  at timestamptz not null default now(),
  kept uuid,
  brand_id uuid,
  row jsonb
);
alter table dup_removed enable row level security;   -- nobody reads it from the website

-- The Reddit item a link points to: c:<comment id> for a comment, p:<post id> for a post.
-- Short links (/s/...) give nothing until they are opened and replaced by the full link.
create or replace function reddit_key(u text, k text) returns text
language sql immutable as $$
  select case
    when u is null or u = '' then null
    when k = 'comment' then 'c:' || lower(substring(u from '(?i)reddit\.com/r/[^/]+/comments/[a-z0-9]+/[^/?#]*/([a-z0-9]+)'))
    else 'p:' || lower(substring(u from '(?i)reddit\.com/r/[^/]+/comments/([a-z0-9]+)'))
  end
$$;

-- Remove one copy: move its client suggestions to the copy that is kept, keep a backup,
-- delete it, and send its task to Trash if nothing is left in it.
create or replace function dup_drop(loser uuid, winner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t uuid; b uuid;
begin
  select task_id, brand_id into t, b from pieces where id = loser;
  if t is null then return; end if;
  begin update suggestions set piece_id = winner where piece_id = loser; exception when others then null; end;
  insert into dup_removed(kept, brand_id, row) select winner, b, to_jsonb(p) from pieces p where p.id = loser;
  delete from pieces where id = loser;
  if not exists (select 1 from pieces where task_id = t) then
    update tasks set trashed_at = coalesce(trashed_at, now()) where id = t;
  end if;
end $$;
revoke all on function dup_drop(uuid, uuid) from public, anon, authenticated;

create or replace function piece_dedupe() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; o record; nw timestamptz;
begin
  if pg_trigger_depth() > 1 then return null; end if;
  k := reddit_key(new.url, new.kind);
  if k is null or k in ('c:', 'p:') then return null; end if;
  nw := coalesce(new.published_at, now());
  for o in select id, coalesce(published_at, '-infinity'::timestamptz) as pub from pieces
           where brand_id = new.brand_id and kind = new.kind and id <> new.id and reddit_key(url, kind) = k loop
    if o.pub > nw then perform dup_drop(new.id, o.id); return null;   -- the other one is newer: it stays
    else perform dup_drop(o.id, new.id); end if;                      -- this one is newer (or equal): it stays
  end loop;
  return null;
end $$;

drop trigger if exists piece_dedupe_t on pieces;
create trigger piece_dedupe_t after insert or update of url on pieces
  for each row when (new.url is not null and new.url <> '') execute function piece_dedupe();

-- One-time clean-up of copies that already exist: keep the latest of each.
do $$
declare r record;
begin
  for r in
    select id, keep from (
      select id,
             first_value(id) over (partition by brand_id, kind, reddit_key(url, kind)
                                   order by coalesce(published_at, '-infinity'::timestamptz) desc, last_check desc nulls last, id desc) as keep,
             reddit_key(url, kind) as k
      from pieces where url is not null and url <> ''
    ) x where k is not null and k not in ('c:', 'p:') and id <> keep
  loop
    perform dup_drop(r.id, r.keep);
  end loop;
end $$;

delete from dup_removed where at < now() - interval '60 days';
select count(*) as copies_removed_so_far from dup_removed;
