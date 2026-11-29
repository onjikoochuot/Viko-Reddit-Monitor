-- Reddit Monitor: UPDATE 1 (run once, after the original setup)
-- Adds: user approval and expelling, per-task assignment, clients with several brands,
-- client view of drafts, and client suggestions.
-- Supabase: SQL Editor > New snippet > paste everything > Run.

-- 1. People need approval before they can use the system
alter table profiles add column if not exists status text not null default 'pending'
  check (status in ('pending','active','blocked'));
update profiles set status = 'active' where role = 'admin';

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean;
begin
  first_user := not exists (select 1 from profiles where role = 'admin');
  insert into profiles (id, email, name, role, status)
  values (
    new.id, new.email,
    coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
    case when first_user then 'admin' else 'member' end,
    case when first_user then 'active' else 'pending' end
  );
  return new;
end $$;

create or replace function is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select role = 'admin' and status = 'active' from profiles where id = auth.uid()), false)
$$;

create or replace function is_active() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select status = 'active' from profiles where id = auth.uid()), false)
$$;

-- 2. Assign individual tasks
alter table tasks add column if not exists assignee uuid references profiles(id) on delete set null;

create or replace function member_task(tid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select is_active() and exists (
    select 1 from tasks t join brands b on b.id = t.brand_id
    where t.id = tid and b.status = 'live'
      and (t.assignee = auth.uid() or (t.assignee is null and b.access = 'member' and b.assignee = auth.uid())))
$$;

create or replace function member_brand(bid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select is_active() and exists (
    select 1 from brands b where b.id = bid and b.status = 'live'
      and ((b.access = 'member' and b.assignee = auth.uid())
           or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee = auth.uid())))
$$;

drop policy if exists b_mem on brands;  create policy b_mem on brands for select to authenticated using (member_brand(id));
drop policy if exists t_mem on tasks;   create policy t_mem on tasks  for select to authenticated using (member_task(id));
drop policy if exists c_mem on pieces;  create policy c_mem on pieces for select to authenticated using (member_task(task_id));

create or replace function submit_link(pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if not (is_admin() or member_task(p.task_id)) then raise exception 'You are not allowed to do that'; end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $$;

-- 3. Clients (one link, several brands)
create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token text not null default replace(gen_random_uuid()::text,'-',''),
  created_at timestamptz not null default now()
);
alter table brands add column if not exists client_id uuid references clients(id) on delete set null;
alter table clients enable row level security;
drop policy if exists cl_admin on clients;
create policy cl_admin on clients for all to authenticated using (is_admin()) with check (is_admin());

-- 4. Client suggestions (kept separate from the drafts themselves)
create table if not exists suggestions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  piece_id uuid not null references pieces(id) on delete cascade,
  who text,
  note text not null,
  status text not null default 'new' check (status in ('new','done','dismissed')),
  created_at timestamptz not null default now()
);
alter table suggestions enable row level security;
drop policy if exists sg_admin on suggestions;
create policy sg_admin on suggestions for all to authenticated using (is_admin()) with check (is_admin());

-- 5. What clients can read and do
create or replace function client_portal(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object('client', c.name, 'brands', coalesce((
    select json_agg(json_build_object('id', b.id, 'name', b.name,
      'live',    (select count(*) from pieces p where p.brand_id = b.id and p.status = 'live'),
      'pending', (select count(*) from pieces p where p.brand_id = b.id and p.status = 'checking'),
      'todo',    (select count(*) from pieces p where p.brand_id = b.id and p.status = 'todo')) order by b.name)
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
    where p.brand_id = b.id and p.status <> 'removed'), '[]'::json))
  from brands b join clients c on c.id = b.client_id
  where c.token = tok and b.id = bid and b.status = 'live'
$$;

create or replace function client_suggest(tok text, pid uuid, note text, who text) returns void
language sql security definer set search_path = public as $$
  insert into suggestions (brand_id, piece_id, note, who)
  select p.brand_id, p.id, left(note, 2000), left(coalesce(who, ''), 100)
  from pieces p join brands b on b.id = p.brand_id join clients c on c.id = b.client_id
  where p.id = pid and c.token = tok and b.status = 'live' and length(trim(coalesce(note, ''))) > 0
$$;

grant execute on function client_portal(text), client_brand(text, uuid), client_suggest(text, uuid, text, text) to anon, authenticated;
