-- Review 2026-12-12 (1): "post removed" / "marked deleted" markers were lost when saved.
-- The link guard cut everything after "#", so comments under a removed post could never come back when the post was live again.
-- Undo: run the older versions of these functions again (supabase/sql) and cut '#post-removed' / '#marked-deleted' from pieces.url.

create or replace function public.pieces_url_guard() returns trigger language plpgsql set search_path to 'public' as $function$
declare mark text;
begin
  if new.url is null or btrim(new.url) = '' then return new; end if;
  if tg_op = 'UPDATE' and new.url is not distinct from old.url then return new; end if;
  new.url := btrim(new.url);
  if new.url ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then new.url := 'https://' || new.url; end if;
  -- only reddit.com, redd.it and their own sub-sites (not look-alikes such as notreddit.com)
  if new.url !~* '^https?://([a-z0-9-]+\.)*(reddit\.com|redd\.it)(/|$)' then
    raise exception 'That is not a Reddit link. Paste the full link that starts with https://www.reddit.com/';
  end if;
  mark := substring(new.url from '#(?:marked-deleted|post-removed)$');
  new.url := rl_full(new.url) || coalesce(mark, '');
  return new;
end $function$;

-- a marker is not a real link: two marked pieces under the same thread are not duplicates of each other
create or replace function public.piece_dedupe() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare k text; o record; nw timestamptz;
begin
  if pg_trigger_depth() > 1 then return null; end if;
  if new.url ~ '#(marked-deleted|post-removed)$' then return null; end if;
  k := reddit_key(new.url, new.kind);
  if k is null or k in ('c:', 'p:') then return null; end if;
  nw := coalesce(new.published_at, now());
  for o in select id, coalesce(published_at, '-infinity'::timestamptz) as pub from pieces
           where brand_id = new.brand_id and kind = new.kind and id <> new.id and url !~ '#(marked-deleted|post-removed)$' and reddit_key(url, kind) = k loop
    if o.pub > nw then perform dup_drop(new.id, o.id); return null;   -- the other one is newer: it stays
    else perform dup_drop(o.id, new.id); end if;                      -- this one is newer (or equal): it stays
  end loop;
  return null;
end $function$;

-- comments come back whenever their post is live again, also when the post was "being confirmed" in between;
-- a comment with its own link is only checked again when the removed post was its last known reason
create or replace function public.pieces_post_cascade() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare ms bigint := (extract(epoch from now())*1000)::bigint; base text;
begin
  if new.kind <> 'post' or new.status is not distinct from old.status then return new; end if;
  base := regexp_replace(coalesce(new.url,''), '#.*$', '');
  if new.status = 'removed' then
    update pieces set status = 'removed', url = coalesce(nullif(base,''), 'https://www.reddit.com/') || '#post-removed', published_at = coalesce(published_at, now()),
      next_check = null, last_check = now(), fix_note = null, fix_at = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'removed', 'm', 'comment irrelevant as post was removed'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url is null;
    update pieces set status = 'removed', next_check = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'removed', 'm', 'comment irrelevant as post was removed'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url is not null and url not like '%#post-removed' and status <> 'removed';
  elsif new.status = 'live' then
    update pieces set status = 'todo', url = null, published_at = null, next_check = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post is live again: back in the queue'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url like '%#post-removed';
    update pieces set status = 'checking', next_check = now(),
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post is live again: checking this comment'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url is not null and url !~ '#(marked-deleted|post-removed)$' and status = 'removed'
      and hist->-1->>'m' = 'comment irrelevant as post was removed';
  end if;
  return new;
end $function$;

-- put the lost marker back on the few rows that hold another page's link instead of their own (nothing else changes)
update pieces set url = regexp_replace(url, '#.*$', '') || '#post-removed'
  where kind = 'comment' and status = 'removed' and url !~ '#' and url !~ '/comments/[a-z0-9]+/[^/]+/[a-z0-9]+' and hist->-1->>'m' = 'comment irrelevant as post was removed';
update pieces set url = regexp_replace(url, '#.*$', '') || '#marked-deleted'
  where status = 'removed' and url !~ '#' and hist->-1->>'m' like 'marked by hand: posted but deleted%'
    and ((kind = 'comment' and url !~ '/comments/[a-z0-9]+/[^/]+/[a-z0-9]+') or (kind = 'post' and url !~ '/comments/'));
