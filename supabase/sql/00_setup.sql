-- Reddit Monitor: database setup
-- Run this ONCE in Supabase: SQL Editor > New query > paste everything > Run.

-- 1. People. The very first account that signs up becomes the admin.
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  role text not null default 'member' check (role in ('admin','member')),
  created_at timestamptz not null default now()
);

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, name, role)
  values (
    new.id, new.email,
    coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
    case when exists (select 1 from profiles where role = 'admin') then 'member' else 'admin' end
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- 2. Brands, tasks and pieces (a piece is one post or one comment)
create table if not exists brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'draft' check (status in ('draft','live')),
  access text not null default 'admin' check (access in ('admin','member','open')),
  assignee uuid references profiles(id) on delete set null,
  open_token text not null default replace(gen_random_uuid()::text,'-',''),
  client_token text not null default replace(gen_random_uuid()::text,'-',''),
  created_at timestamptz not null default now()
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  label text,
  sub text,
  thread text,
  created_at timestamptz not null default now()
);

create table if not exists pieces (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  kind text not null check (kind in ('post','comment')),
  ptitle text,
  body text,
  links jsonb not null default '[]',
  att jsonb not null default '[]',
  url text,
  published_at timestamptz,
  status text not null default 'todo' check (status in ('todo','checking','live','removed')),
  stage int not null default 0,
  next_check timestamptz,
  last_check timestamptz,
  score int not null default 0,
  replies int not null default 0,
  title text,
  hist jsonb not null default '[]',
  sort int not null default 0
);
create index if not exists pieces_due on pieces (next_check) where next_check is not null;

-- 3. Security rules
create or replace function is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select role = 'admin' from profiles where id = auth.uid()), false)
$$;

alter table profiles enable row level security;
alter table brands   enable row level security;
alter table tasks    enable row level security;
alter table pieces   enable row level security;

drop policy if exists p_sel on profiles;  create policy p_sel on profiles for select to authenticated using (is_admin() or id = auth.uid());
drop policy if exists p_upd on profiles;  create policy p_upd on profiles for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists b_admin on brands;  create policy b_admin on brands for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists b_mem on brands;    create policy b_mem on brands for select to authenticated
  using (status = 'live' and access = 'member' and assignee = auth.uid());

drop policy if exists t_admin on tasks;   create policy t_admin on tasks for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists t_mem on tasks;     create policy t_mem on tasks for select to authenticated
  using (exists (select 1 from brands b where b.id = brand_id and b.status = 'live' and b.access = 'member' and b.assignee = auth.uid()));

drop policy if exists c_admin on pieces;  create policy c_admin on pieces for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists c_mem on pieces;    create policy c_mem on pieces for select to authenticated
  using (exists (select 1 from brands b where b.id = brand_id and b.status = 'live' and b.access = 'member' and b.assignee = auth.uid()));

-- 4. Functions the app calls. Tracking starts the moment a link is saved:
--    first check after 1 minute, then 30 min, 1 hour, 8 hours, then every 24 hours.
create or replace function submit_link(pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces; b brands;
begin
  select * into p from pieces where id = pid;
  select * into b from brands where id = p.brand_id;
  if not (is_admin() or (b.status = 'live' and b.access = 'member' and b.assignee = auth.uid())) then
    raise exception 'You are not allowed to do that';
  end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $$;

create or replace function open_submit(tok text, pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces p
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
    from brands b
   where p.id = pid and p.brand_id = b.id and b.open_token = tok
     and b.access = 'open' and b.status = 'live' and p.url is null;
end $$;

create or replace function open_brand(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object(
    'brand', json_build_object('id', b.id, 'name', b.name),
    'tasks', coalesce((select json_agg(json_build_object('id', t.id, 'label', t.label, 'sub', t.sub, 'thread', t.thread) order by t.created_at)
                         from tasks t where t.brand_id = b.id), '[]'::json),
    'pieces', coalesce((select json_agg(row_to_json(p) order by p.sort)
                         from pieces p where p.brand_id = b.id), '[]'::json))
  from brands b where b.open_token = tok and b.access = 'open' and b.status = 'live'
$$;

-- What a client sees: only items that are live. Deleted items are never included.
create or replace function client_report(tok text) returns json
language sql security definer set search_path = public as $$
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
$$;

grant execute on function open_brand(text), open_submit(text, uuid, text), client_report(text) to anon, authenticated;
grant execute on function submit_link(uuid, text) to authenticated;
