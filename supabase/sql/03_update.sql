-- Reddit Monitor: UPDATE 3 (run once, after update 1 and 2)
-- Adds: clients can see deleted work, who published each item, and login / active-time tracking for the team.
-- Supabase: SQL Editor > New snippet > paste everything > Run.

-- 1. Remember who published each item
alter table pieces add column if not exists submitted_by uuid references profiles(id) on delete set null;

create or replace function submit_link(pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if not (is_admin() or member_task(p.task_id)) then raise exception 'You are not allowed to do that'; end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(), submitted_by = auth.uid(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $$;

-- 2. Login and activity tracking
create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  ended_at timestamptz,
  active_seconds int not null default 0
);
create index if not exists sessions_by_person on sessions (profile_id, started_at desc);
alter table sessions enable row level security;
drop policy if exists s_admin on sessions;
create policy s_admin on sessions for select to authenticated using (is_admin());

create or replace function session_start() returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into sessions (profile_id) values (auth.uid()) returning id into sid;
  return sid;
end $$;

create or replace function session_ping(sid uuid, secs int) returns void
language sql security definer set search_path = public as $$
  update sessions set last_seen = now(), active_seconds = active_seconds + least(greatest(coalesce(secs,0),0),120)
  where id = sid and profile_id = auth.uid() and ended_at is null
$$;

create or replace function session_end(sid uuid) returns void
language sql security definer set search_path = public as $$
  update sessions set ended_at = now(), last_seen = now() where id = sid and profile_id = auth.uid() and ended_at is null
$$;

grant execute on function session_start(), session_ping(uuid, int), session_end(uuid) to authenticated;

-- 3. Clients now also see deleted work, and the portal home counts it
create or replace function client_portal(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object('client', c.name, 'brands', coalesce((
    select json_agg(json_build_object('id', b.id, 'name', b.name,
      'live',    (select count(*) from pieces p where p.brand_id = b.id and p.status = 'live'),
      'pending', (select count(*) from pieces p where p.brand_id = b.id and p.status = 'checking'),
      'todo',    (select count(*) from pieces p where p.brand_id = b.id and p.status = 'todo'),
      'removed', (select count(*) from pieces p where p.brand_id = b.id and p.status = 'removed')) order by b.name)
    from brands b where b.client_id = c.id and b.status = 'live'), '[]'::json))
  from clients c where c.token = tok
$$;

create or replace function client_brand(tok text, bid uuid) returns json
language sql security definer set search_path = public as $$
  select json_build_object('brand', b.name, 'client', c.name, 'pieces', coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'kind', p.kind, 'ptitle', p.ptitle, 'body', p.body, 'links', p.links,
      'att', (select coalesce(json_agg(json_build_object('n', a->>'n', 't', a->>'t')), '[]'::json) from jsonb_array_elements(p.att) a),
      'url', p.url, 'at', p.published_at, 'status', p.status, 'score', p.score, 'replies', p.replies,
      'task', t.label, 'sub', t.sub, 'thread', t.thread,
      'post_url', case when p.kind = 'post' then p.url
                       else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
      'sugg', (select coalesce(json_agg(json_build_object('note', s.note, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]'::json)
               from suggestions s where s.piece_id = p.id)
    ) order by t.created_at, p.sort)
    from pieces p join tasks t on t.id = p.task_id
    where p.brand_id = b.id), '[]'::json))
  from brands b join clients c on c.id = b.client_id
  where c.token = tok and b.id = bid and b.status = 'live'
$$;

grant execute on function client_portal(text), client_brand(text, uuid) to anon, authenticated;
