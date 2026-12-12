-- Review 2026-12-12 (2): who may change what, and what public links show.
-- Undo: run the older versions of these functions again (supabase/sql); grants: grant execute ... to authenticated.

-- one piece of work: staff only for brands they can open, team members only for their own tasks
create or replace function public.piece_ok(p_brand uuid, p_task uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce(public.brand_ok(p_brand), false) or coalesce(public.member_task(p_task), false) $function$;
revoke all on function public.piece_ok(uuid, uuid) from public, anon;
grant execute on function public.piece_ok(uuid, uuid) to authenticated, service_role;

create or replace function public.piece_can(p_brand uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce(public.brand_ok(p_brand), false) or coalesce(public.member_brand(p_brand), false) $function$;

do $do$
declare f record; d text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('piece_flag', 'piece_resolve', 'piece_reset', 'piece_mark_deleted', 'piece_set_status') loop
    d := replace(pg_get_functiondef(f.oid), 'piece_can(p.brand_id)', 'piece_ok(p.brand_id, p.task_id)');
    if d not like '%piece_ok(%' then raise exception 'Check % by hand: its access line looks different', f.proname; end if;
    execute d;
  end loop;
end $do$;

create or replace function public.draft_flag(did uuid, note text) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not exists (select 1 from reddit_drafts where id = did and coalesce(brand_ok(brand_id), false)) then raise exception 'Not allowed'; end if;
  update reddit_drafts set fix_note = coalesce(nullif(trim(note),''), 'Needs changes'), fix_at = now(), fix_by = auth.uid() where id = did;
end $function$;
create or replace function public.draft_resolve(did uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not exists (select 1 from reddit_drafts where id = did and coalesce(brand_ok(brand_id), false)) then raise exception 'Not allowed'; end if;
  update reddit_drafts set fix_note = null, fix_at = null, fix_by = null where id = did;
end $function$;

-- "Needs changes" really blocks publishing until Resolve is pressed
create or replace function public.submit_link(pid uuid, u text) returns void language plpgsql security definer set search_path to 'public' as $function$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if not (is_admin() or member_task(p.task_id) or (has_perm('links_submit') and brand_ok(p.brand_id))) then
    raise exception 'You are not allowed to do that'; end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  if p.url is null and p.fix_at is not null then raise exception 'This one was sent back for changes. Edit it and press Resolve first.'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(), submitted_by = auth.uid(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $function$;
create or replace function public.open_submit(tok text, pid uuid, u text) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  if exists (select 1 from pieces p join brands b on b.id = p.brand_id where p.id = pid and b.open_token = tok and p.url is null and p.fix_at is not null) then
    raise exception 'This one is being changed right now. Please do another one first.'; end if;
  update pieces p
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
    from brands b, tasks t
   where p.id = pid and p.brand_id = b.id and t.id = p.task_id and b.open_token = tok
     and b.access = 'open' and b.status = 'live' and p.url is null
     and b.archived_at is null and b.trashed_at is null and t.archived_at is null and t.trashed_at is null;
end $function$;

-- the public work link shows the work, not who did it, the check history or the team's notes
create or replace function public.open_brand(tok text) returns json language sql security definer set search_path to 'public' as $function$
  select json_build_object(
    'brand', json_build_object('id', b.id, 'name', b.name, 'due_on', b.due_on),
    'tasks', coalesce((select json_agg(json_build_object('id', t.id, 'label', t.label, 'sub', t.sub, 'thread', t.thread, 'kind', t.kind, 'seq', t.seq, 'brand_id', t.brand_id, 'due_on', t.due_on) order by t.created_at)
                         from tasks t where t.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json),
    'pieces', coalesce((select json_agg(to_jsonb(p) - array['hist', 'submitted_by', 'author', 'fix_note', 'fix_by'] order by p.sort)
                         from pieces p join tasks t on t.id = p.task_id
                        where p.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json))
  from brands b where b.open_token = tok and b.access = 'open' and b.status = 'live'
     and b.archived_at is null and b.trashed_at is null
$function$;

-- client links: nothing from the Trash
create or replace function public.client_report(tok text) returns json language sql security definer set search_path to 'public' as $function$
  select json_build_object(
    'brand', b.name,
    'items', coalesce((
      select json_agg(json_build_object(
        'kind', p.kind, 'at', p.published_at, 'url', p.url,
        'post_url', case when p.kind = 'post' then p.url
                         else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
        'score', p.score, 'replies', p.replies, 'title', coalesce(p.ptitle, p.title)) order by p.published_at)
      from pieces p join tasks t on t.id = p.task_id
      where p.brand_id = b.id and p.status = 'live' and t.trashed_at is null), '[]'::json))
  from brands b where b.client_token = tok and b.trashed_at is null
$function$;
create or replace function public.client_suggest(tok text, pid uuid, note text, who text) returns void language sql security definer set search_path to 'public' as $function$
  insert into suggestions (brand_id, piece_id, note, who)
  select p.brand_id, p.id, left(note, 2000), left(coalesce(who, ''), 100)
  from pieces p join tasks t on t.id = p.task_id join brands b on b.id = p.brand_id join clients c on c.id = b.client_id
  where p.id = pid and c.token = tok and b.status = 'live' and b.trashed_at is null and t.trashed_at is null and length(trim(coalesce(note, ''))) > 0
$function$;

-- trigger functions are run by the database itself: nobody needs to call them over the internet
do $do$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prorettype = 'trigger'::regtype and p.proname not like 'viko\_%' and p.prosecdef loop
    execute 'revoke execute on function ' || f.sig || ' from public, anon, authenticated';
  end loop;
end $do$;

-- faster pages: the columns every screen searches by
create index if not exists pieces_task on public.pieces (task_id);
create index if not exists pieces_brand on public.pieces (brand_id);
create index if not exists tasks_brand on public.tasks (brand_id);
create index if not exists tasks_assignee on public.tasks (assignee) where assignee is not null;
create index if not exists acc_items_brand on public.acc_items (brand_id);
create index if not exists reddit_drafts_task on public.reddit_drafts (task_id) where task_id is not null;
