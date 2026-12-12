-- The functions as they were before the 2026-12-12 review. Run this file to undo the two review migrations (the added indexes and the 8 repaired links may stay).
CREATE OR REPLACE FUNCTION public.client_report(tok text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'brand', b.name,
    'items', coalesce((
      select json_agg(json_build_object(
        'kind', p.kind, 'at', p.published_at, 'url', p.url,
        'post_url', case when p.kind = 'post' then p.url
                         else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
        'score', p.score, 'replies', p.replies, 'title', coalesce(p.ptitle, p.title)) order by p.published_at)
      from pieces p join tasks t on t.id = p.task_id
      where p.brand_id = b.id and p.status = 'live'), '[]'::json))
  from brands b where b.client_token = tok
$function$
;

CREATE OR REPLACE FUNCTION public.client_suggest(tok text, pid uuid, note text, who text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into suggestions (brand_id, piece_id, note, who)
  select p.brand_id, p.id, left(note, 2000), left(coalesce(who, ''), 100)
  from pieces p join brands b on b.id = p.brand_id join clients c on c.id = b.client_id
  where p.id = pid and c.token = tok and b.status = 'live' and length(trim(coalesce(note, ''))) > 0
$function$
;

CREATE OR REPLACE FUNCTION public.draft_flag(did uuid, note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(is_staff(),false) then raise exception 'Not allowed'; end if;
  update reddit_drafts set fix_note = coalesce(nullif(trim(note),''), 'Needs changes'), fix_at = now(), fix_by = auth.uid() where id = did;
end $function$
;

CREATE OR REPLACE FUNCTION public.draft_resolve(did uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(is_staff(),false) then raise exception 'Not allowed'; end if;
  update reddit_drafts set fix_note = null, fix_at = null, fix_by = null where id = did;
end $function$
;

CREATE OR REPLACE FUNCTION public.open_brand(tok text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'brand', json_build_object('id', b.id, 'name', b.name, 'due_on', b.due_on),
    'tasks', coalesce((select json_agg(json_build_object('id', t.id, 'label', t.label, 'sub', t.sub, 'thread', t.thread, 'kind', t.kind, 'seq', t.seq, 'brand_id', t.brand_id, 'due_on', t.due_on) order by t.created_at)
                         from tasks t where t.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json),
    'pieces', coalesce((select json_agg(row_to_json(p) order by p.sort)
                         from pieces p join tasks t on t.id = p.task_id
                        where p.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json))
  from brands b where b.open_token = tok and b.access = 'open' and b.status = 'live'
     and b.archived_at is null and b.trashed_at is null
$function$
;

CREATE OR REPLACE FUNCTION public.open_submit(tok text, pid uuid, u text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces p
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
    from brands b, tasks t
   where p.id = pid and p.brand_id = b.id and t.id = p.task_id and b.open_token = tok
     and b.access = 'open' and b.status = 'live' and p.url is null
     and b.archived_at is null and b.trashed_at is null and t.archived_at is null and t.trashed_at is null;
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_can(p_brand uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(public.is_staff(),false) or coalesce(public.member_brand(p_brand),false) $function$
;

CREATE OR REPLACE FUNCTION public.piece_dedupe()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_flag(pid uuid, note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  if p.url is not null then raise exception 'This one already has a link. Use Fix link instead.'; end if;
  update pieces set fix_note = coalesce(nullif(trim(note),''), 'Needs changes'), fix_at = now(), fix_by = auth.uid() where id = pid;
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_mark_deleted(pid uuid, note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces; t tasks; base text;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  select * into t from tasks where id = p.task_id;
  base := coalesce(nullif(t.thread,''), 'https://www.reddit.com/r/' || coalesce(nullif(regexp_replace(coalesce(t.sub,''),'^/?r/',''),''),'reddit') || '/');
  update pieces set status = 'removed', url = coalesce(url, base || '#marked-deleted'), published_at = coalesce(published_at, now()), submitted_by = coalesce(submitted_by, auth.uid()),
    next_check = null, last_check = now(), fix_note = null, fix_at = null, fix_by = null,
    hist = (coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', (extract(epoch from now())*1000)::bigint, 's', 'removed', 'm', 'marked by hand: posted but deleted' || coalesce(' ('||nullif(note,'')||')','')))),
    stage = coalesce(stage,0) + 1
  where id = pid;
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_reset(pid uuid, note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces; ms bigint := (extract(epoch from now())*1000)::bigint;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  update pieces set url = null, status = 'todo', published_at = null, submitted_by = null, next_check = null, last_check = null, stage = 0,
    hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'undone by hand: back to not published' || coalesce(' (' || nullif(note,'') || ')', '')))
  where id = pid;
  -- a post undone: comments that were only marked because the post was removed go back to the queue
  if p.kind = 'post' then
    update pieces set status = 'todo', url = null, published_at = null, next_check = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post undone: back in the queue'))
    where task_id = p.task_id and id <> pid and kind = 'comment' and url like '%#post-removed';
  end if;
  -- the plan item becomes open again
  update acc_items set status = 'pushed', updated_at = now() where piece_id = pid and status not in ('planned', 'pushed');
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_resolve(pid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  update pieces set fix_note = null, fix_at = null, fix_by = null where id = pid;
end $function$
;

CREATE OR REPLACE FUNCTION public.piece_set_status(pid uuid, s text, note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces; ms bigint := (extract(epoch from now())*1000)::bigint;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  if s = 'removed' then perform piece_mark_deleted(pid, note); return; end if;
  if s <> 'live' then raise exception 'Unknown status'; end if;
  if p.url is null or p.url ~ '#(marked-deleted|post-removed)$' then raise exception 'Paste the Reddit link first (Change link), then mark it live.'; end if;
  update pieces set status = 'live', next_check = now() + interval '1 day', last_check = now(),
    hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'live', 'm', 'marked live by hand' || coalesce(' (' || nullif(note,'') || ')', '')))
  where id = pid;
  update acc_items set status = 'pushed', updated_at = now() where piece_id = pid and status = 'deleted';
end $function$
;

CREATE OR REPLACE FUNCTION public.pieces_post_cascade()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  elsif old.status = 'removed' and new.status = 'live' then
    update pieces set status = 'todo', url = null, published_at = null, next_check = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post is live again: back in the queue'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url like '%#post-removed';
    update pieces set status = 'checking', next_check = now(),
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post is live again: checking this comment'))
    where task_id = new.task_id and id <> new.id and kind = 'comment' and url is not null and url not like '%#post-removed' and status = 'removed'
      and hist @> '[{"m":"comment irrelevant as post was removed"}]';
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.pieces_url_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.url is null or btrim(new.url) = '' then return new; end if;
  if tg_op = 'UPDATE' and new.url is not distinct from old.url then return new; end if;
  new.url := btrim(new.url);
  if new.url ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then new.url := 'https://' || new.url; end if;
  if new.url !~* '^https?://[^/\s]*(reddit\.com|redd\.it)(/|$)' then
    raise exception 'That is not a Reddit link. Paste the full link that starts with https://www.reddit.com/';
  end if;
  new.url := rl_full(new.url);
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_link(pid uuid, u text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if not (is_admin() or member_task(p.task_id) or (has_perm('links_submit') and brand_ok(p.brand_id))) then
    raise exception 'You are not allowed to do that'; end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(), submitted_by = auth.uid(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $function$
;