-- The part of the real database the tests need (tables and the functions the migrations build on), copied 2026-12-12. Test only.
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true),'')::uuid $$;
create table profiles(id uuid, role text);
create table clients(id uuid, name text, token text);
create table brands(id uuid primary key, name text, status text, access text, assignee uuid, open_token text, client_token text, client_id uuid, archived_at timestamptz, trashed_at timestamptz, due_on date, created_by uuid);
create table tasks(id uuid primary key, brand_id uuid, label text, sub text, thread text, created_at timestamptz default now(), assignee uuid, archived_at timestamptz, trashed_at timestamptz, due_on date, kind text, seq int);
create table pieces(id uuid primary key, task_id uuid, brand_id uuid, kind text, ptitle text, body text, links jsonb, att jsonb, url text, published_at timestamptz, status text, stage int, next_check timestamptz, last_check timestamptz, score int, replies int, title text, hist jsonb, sort int, submitted_by uuid, snip text, author text, confirm_at timestamptz, fix_note text, fix_at timestamptz, fix_by uuid);
create table reddit_drafts(id uuid, brand_id uuid, task_id uuid, fix_note text, fix_at timestamptz, fix_by uuid);
create table suggestions(brand_id uuid, piece_id uuid, note text, who text);
create table dup_removed(at timestamptz default now(), kept uuid, brand_id uuid, row jsonb);
create table acc_items(id uuid, brand_id uuid, piece_id uuid, status text, updated_at timestamptz);

create function is_admin() returns boolean language sql stable as $$ select exists(select 1 from profiles where id = auth.uid() and role='admin') $$;
create function is_staff() returns boolean language sql stable as $$ select exists(select 1 from profiles where id = auth.uid() and role<>'member') $$;
create function is_active() returns boolean language sql stable as $$ select auth.uid() is not null $$;
create function has_perm(k text) returns boolean language sql stable as $$ select is_admin() $$;
create function in_scope(u uuid) returns boolean language sql stable as $$ select u = auth.uid() $$;
create function brand_ok(bid uuid) returns boolean language plpgsql stable as $$
begin
  if not is_staff() then return false; end if;
  if is_admin() or has_perm('brand_view_all') then return true; end if;
  return exists (select 1 from brands b where b.id = bid and (b.created_by = auth.uid() or (b.assignee is not null and in_scope(b.assignee)) or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee is not null and in_scope(t.assignee))));
end $$;
create function member_task(tid uuid) returns boolean language sql stable as $$
  select is_active() and exists (select 1 from tasks t join brands b on b.id = t.brand_id where t.id = tid and b.status = 'live' and t.archived_at is null and t.trashed_at is null and b.archived_at is null and b.trashed_at is null
      and (t.assignee = auth.uid() or (t.assignee is null and b.access = 'member' and b.assignee = auth.uid()))) $$;
create function member_brand(bid uuid) returns boolean language sql stable as $$
  select is_active() and exists (select 1 from brands b where b.id = bid and b.status = 'live' and ((b.access = 'member' and b.assignee = auth.uid()) or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee = auth.uid()))) $$;
create function piece_can(p_brand uuid) returns boolean language sql stable as $$ select coalesce(is_staff(),false) or coalesce(member_brand(p_brand),false) $$;
create function reddit_key(u text, k text) returns text language sql immutable as $$
  select case when u is null or u = '' then null
    when k = 'comment' then 'c:' || lower(substring(u from '(?i)reddit\.com/r/[^/]+/comments/[a-z0-9]+/[^/?#]*/([a-z0-9]+)'))
    else 'p:' || lower(substring(u from '(?i)reddit\.com/r/[^/]+/comments/([a-z0-9]+)')) end $$;
create function rl_full(u text) returns text language plpgsql immutable as $$
declare x text := btrim(u); m text[];
begin
  if x is null or x = '' then return u; end if;
  if x ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then x := 'https://' || x; end if;
  if x !~* '^https?://([a-z0-9-]+\.)?reddit\.com/' then return x; end if;
  x := regexp_replace(x, '[?#].*$', '');
  x := regexp_replace(x, '^https?://([a-z0-9-]+\.)?reddit\.com', 'https://www.reddit.com', 'i');
  if x ~* '^https://www\.reddit\.com/(r|u|user)/[^/]+/s/[a-z0-9]+' then return x; end if;
  m := regexp_match(x, '^https://www\.reddit\.com/r/([^/]+)/comments/([a-z0-9]+)(?:/([^/]*))?(?:/([a-z0-9]+))?', 'i');
  if m is null then return x; end if;
  if m[4] is not null then return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/comment/' || lower(m[4]) || '/'; end if;
  if m[3] is not null and m[3] <> '' and lower(m[3]) <> 'comment' then return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/' || m[3] || '/'; end if;
  return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/';
end $$;
create function dup_drop(loser uuid, winner uuid) returns void language plpgsql as $$
declare t uuid; b uuid;
begin
  select task_id, brand_id into t, b from pieces where id = loser;
  if t is null then return; end if;
  insert into dup_removed(kept, brand_id, row) select winner, b, to_jsonb(p) from pieces p where p.id = loser;
  delete from pieces where id = loser;
  if not exists (select 1 from pieces where task_id = t) then update tasks set trashed_at = coalesce(trashed_at, now()) where id = t; end if;
end $$;
create function piece_flag(pid uuid, note text) returns void language plpgsql as $$
declare p pieces;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  if p.url is not null then raise exception 'This one already has a link. Use Fix link instead.'; end if;
  update pieces set fix_note = coalesce(nullif(trim(note),''), 'Needs changes'), fix_at = now(), fix_by = auth.uid() where id = pid;
end $$;
create function piece_resolve(pid uuid) returns void language plpgsql as $$
declare p pieces;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  update pieces set fix_note = null, fix_at = null, fix_by = null where id = pid;
end $$;
create function piece_mark_deleted(pid uuid, note text default null) returns void language plpgsql as $$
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
end $$;
create function piece_reset(pid uuid, note text default null) returns void language plpgsql as $$
declare p pieces; ms bigint := (extract(epoch from now())*1000)::bigint;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  update pieces set url = null, status = 'todo', published_at = null, submitted_by = null, next_check = null, last_check = null, stage = 0,
    hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'undone by hand: back to not published' || coalesce(' (' || nullif(note,'') || ')', '')))
  where id = pid;
  if p.kind = 'post' then
    update pieces set status = 'todo', url = null, published_at = null, next_check = null,
      hist = coalesce(hist,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', ms, 's', 'checking', 'm', 'post undone: back in the queue'))
    where task_id = p.task_id and id <> pid and kind = 'comment' and url like '%#post-removed';
  end if;
  update acc_items set status = 'pushed', updated_at = now() where piece_id = pid and status not in ('planned', 'pushed');
end $$;
create function piece_set_status(pid uuid, s text, note text default null) returns void language plpgsql as $$
declare p pieces; ms bigint := (extract(epoch from now())*1000)::bigint;
begin
  select * into p from pieces where id = pid; if not found then raise exception 'Not found'; end if;
  if not piece_can(p.brand_id) then raise exception 'Not allowed'; end if;
  if s = 'removed' then perform piece_mark_deleted(pid, note); return; end if;
  if s <> 'live' then raise exception 'Unknown status'; end if;
  if p.url is null or p.url ~ '#(marked-deleted|post-removed)$' then raise exception 'Paste the Reddit link first (Change link), then mark it live.'; end if;
  update pieces set status = 'live' where id = pid;
end $$;
create function pieces_url_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create function piece_dedupe() returns trigger language plpgsql as $$ begin return null; end $$;
create function pieces_post_cascade() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger pieces_url_guard before insert or update of url on pieces for each row execute function pieces_url_guard();
create trigger piece_dedupe_t after insert or update of url on pieces for each row when (new.url is not null and new.url <> '') execute function piece_dedupe();
create trigger pieces_post_cascade after update of status on pieces for each row execute function pieces_post_cascade();
