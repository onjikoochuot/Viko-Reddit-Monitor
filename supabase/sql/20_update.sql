-- Update 20: in-app messages (kept 90 days), client messages with a clearance permission,
-- training-only drafts, real experiences, community rules.
-- Run update 19 first. Safe to run more than once.

-- 1. Reddit work additions
alter table reddit_drafts  add column if not exists training boolean not null default false;
alter table brand_profiles add column if not exists experiences text;
alter table brand_profiles add column if not exists rules jsonb not null default '{}'::jsonb;
alter table find_jobs      add column if not exists rules jsonb not null default '{}'::jsonb;
alter table report_jobs    add column if not exists rules jsonb not null default '{}'::jsonb;

-- a training-only draft can never be pushed into the brand's tasks
create or replace function reddit_drafts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.training and new.status = 'pushed' then
    raise exception 'Training-only drafts cannot be pushed into tasks. Untick Training only first.'; end if;
  if auth.uid() is null or is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status in ('approved','pushed') then raise exception 'Create the draft first, then approve it'; end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'approved' and not has_perm('reddit_approve') then raise exception 'You are not allowed to approve drafts'; end if;
    if new.status = 'pushed' and not has_perm('reddit_push') then raise exception 'You are not allowed to push drafts into brand tasks'; end if;
  end if;
  return new;
end $$;

-- 2. Who may see client messages ("clearance"). Admin always. Others only when the admin allows it.
--    A team member can be given it too (stored as a personal permission).
create or replace function msg_clear() returns boolean
language plpgsql security definer set search_path = public stable as $$
declare r text; s text; o jsonb;
begin
  select role, status, perms into r, s, o from profiles where id = auth.uid();
  if s is distinct from 'active' then return false; end if;
  if r = 'admin' then return true; end if;
  if o ->> 'client_msgs' is not null then return (o ->> 'client_msgs') = 'true'; end if;
  return r in ('supermanager','manager')
     and exists (select 1 from role_perm_defaults d where d.role = r and d.perm = 'client_msgs');
end $$;

-- members keep only this one personal setting; managers keep all of theirs
create or replace function profiles_clear_perms() returns trigger
language plpgsql as $$
begin
  if new.role not in ('manager','supermanager') then
    if new.role is not distinct from old.role and new.perms ? 'client_msgs' then
      new.perms := jsonb_build_object('client_msgs', new.perms -> 'client_msgs');
    else
      new.perms := '{}'::jsonb;
    end if;
  end if;
  return new;
end $$;

create or replace function my_perms() returns json
language plpgsql security definer set search_path = public stable as $$
declare r text; s text; o jsonb; res text[];
begin
  select role, status, perms into r, s, o from profiles where id = auth.uid();
  if s is distinct from 'active' then return json_build_object('role', r, 'perms', '[]'::json); end if;
  if r = 'admin' then return json_build_object('role', r, 'perms', '["*"]'::json); end if;
  if r = 'member' then
    return json_build_object('role', r, 'perms', case when msg_clear() then '["client_msgs"]'::json else '[]'::json end);
  end if;
  if r not in ('supermanager','manager') then return json_build_object('role', r, 'perms', '[]'::json); end if;
  select coalesce(array_agg(k), '{}') into res from (
    select d.perm as k from role_perm_defaults d
     where d.role = r and not perm_locked(d.perm) and (o ->> d.perm) is null
    union
    select e.key from jsonb_each_text(o) e where e.value = 'true' and not perm_locked(e.key)
  ) q;
  return json_build_object('role', r, 'perms', to_json(res));
end $$;

-- 3. Can this person see the brand's team channel?
create or replace function msg_brand_ok(bid uuid) returns boolean
language plpgsql security definer set search_path = public stable as $$
declare r text;
begin
  r := my_role();
  if r is null then return false; end if;
  if r = 'admin' then return true; end if;
  if r in ('supermanager','manager') then
    return brand_ok(bid) or exists (select 1 from brands b where b.id = bid and b.created_by = auth.uid());
  end if;
  return exists (select 1 from brands b where b.id = bid and b.status = 'live'
                  and (b.assignee = auth.uid()
                       or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee = auth.uid())));
end $$;

-- Can this person see messages from this client (about this brand)?
create or replace function msg_client_ok(cid uuid, bid uuid) returns boolean
language plpgsql security definer set search_path = public stable as $$
begin
  if cid is null or not msg_clear() then return false; end if;
  if is_admin() then return true; end if;
  if bid is not null then return msg_brand_ok(bid); end if;
  return exists (select 1 from brands b where b.client_id = cid and msg_brand_ok(b.id));
end $$;

-- the list of people anyone can message (names only)
create or replace function msg_people() returns table (id uuid, name text, role text)
language sql security definer set search_path = public stable as $$
  select p.id, p.name, p.role from profiles p
   where p.status = 'active' and my_role() is not null
   order by p.name
$$;

-- a simple, fixed way of sorting a message into a category (the same rules are used on the page)
create or replace function msg_guess_cat(t text) returns text
language sql immutable as $$
  select case
    when t ~* '\m(urgent|asap|immediately|right now|emergency)\M' then 'Urgent'
    when t ~* '\m(invoice|payment|pay|paid|price|pricing|cost|quote|refund|billing|charge)\M' then 'Billing'
    when t ~* '\m(removed|deleted|taken down|banned|flagged|not showing)\M' then 'Removed or deleted'
    when t ~* '\m(approve|approved|approval|go ahead|looks good|ok to)\M' then 'Approval'
    when t ~* '\m(change|update|edit|replace|different|instead|rewrite|swap)\M' then 'Change request'
    when t ~* '\m(report|results|screenshot|pdf|tracking|numbers)\M' then 'Report'
    when t like '%?%' then 'Question'
    else 'General' end
$$;

-- 4. Messages
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('team','client')),
  brand_id uuid references brands(id) on delete set null,     -- the brand it is about (optional)
  client_id uuid references clients(id) on delete cascade,    -- client conversations
  client_name text,
  to_id uuid references profiles(id) on delete cascade,       -- direct message to one person
  sender_id uuid references profiles(id) on delete set null,
  sender_name text not null default '',
  from_client boolean not null default false,
  internal boolean not null default false,                    -- a team note inside a client conversation (the client never sees it)
  category text not null default 'General',
  body text not null default '',
  files jsonb not null default '[]'::jsonb,
  handled_at timestamptz,
  handled_by uuid references profiles(id) on delete set null
);
create index if not exists messages_client_idx on messages (client_id, created_at);
create index if not exists messages_brand_idx on messages (brand_id, created_at);
create index if not exists messages_time_idx on messages (created_at);
alter table messages enable row level security;

drop policy if exists msg_sel on messages;
create policy msg_sel on messages for select to authenticated using (
  created_at > now() - interval '90 days' and (
    (kind = 'team' and my_role() is not null and (
         (to_id is null and brand_id is null)
      or (to_id is null and brand_id is not null and msg_brand_ok(brand_id))
      or (to_id is not null and (sender_id = auth.uid() or to_id = auth.uid()))))
    or (kind = 'client' and msg_client_ok(client_id, brand_id))));

drop policy if exists msg_ins on messages;
create policy msg_ins on messages for insert to authenticated with check (
  sender_id = auth.uid() and from_client = false and (
    (kind = 'team' and client_id is null and internal = false and my_role() is not null and (
         (to_id is null and brand_id is null)
      or (to_id is null and brand_id is not null and msg_brand_ok(brand_id))
      or (to_id is not null and exists (select 1 from profiles p where p.id = to_id and p.status = 'active'))))
    or (kind = 'client' and client_id is not null and to_id is null and msg_client_ok(client_id, brand_id))));

drop policy if exists msg_upd on messages;
create policy msg_upd on messages for update to authenticated
  using (kind = 'client' and msg_client_ok(client_id, brand_id))
  with check (kind = 'client' and msg_client_ok(client_id, brand_id));

drop policy if exists msg_del on messages;
create policy msg_del on messages for delete to authenticated using (
  is_admin() or (sender_id = auth.uid() and (kind = 'team' or msg_client_ok(client_id, brand_id))));

create or replace function messages_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      select name into new.sender_name from profiles where id = auth.uid();
      new.sender_name := coalesce(new.sender_name, '');
    end if;
    new.body := left(coalesce(new.body, ''), 4000);
    if jsonb_typeof(new.files) is distinct from 'array' then new.files := '[]'::jsonb; end if;
    if jsonb_array_length(new.files) > 5 or length(new.files::text) > 2500000 then
      raise exception 'Too many or too large attachments (up to 5 files, about 1.5 MB in all)'; end if;
    if length(trim(new.body)) = 0 and jsonb_array_length(new.files) = 0 then
      raise exception 'Write a message first'; end if;
    if new.category not in ('General','Question','Change request','Approval','Billing','Report','Removed or deleted','Urgent') then
      new.category := msg_guess_cat(new.body); end if;
    if auth.uid() is not null then
      new.created_at := now(); new.handled_at := null; new.handled_by := null;
    end if;
    return new;
  end if;
  -- updates: only the category, the brand and "done" can change
  if auth.uid() is not null then
    if new.id is distinct from old.id or new.kind is distinct from old.kind or new.client_id is distinct from old.client_id
       or new.sender_id is distinct from old.sender_id or new.body is distinct from old.body
       or new.files is distinct from old.files or new.from_client is distinct from old.from_client
       or new.internal is distinct from old.internal or new.created_at is distinct from old.created_at
       or new.to_id is distinct from old.to_id or new.sender_name is distinct from old.sender_name then
      raise exception 'A sent message cannot be edited'; end if;
    if new.category not in ('General','Question','Change request','Approval','Billing','Report','Removed or deleted','Urgent') then
      new.category := old.category; end if;
    if new.handled_at is distinct from old.handled_at then
      new.handled_by := case when new.handled_at is null then null else auth.uid() end; end if;
  end if;
  return new;
end $$;
drop trigger if exists messages_guard_t on messages;
create trigger messages_guard_t before insert or update on messages for each row execute function messages_guard();

-- 5. What a client can do from their link (they only ever see their own conversation)
create or replace function client_msgs(tok text) returns json
language plpgsql security definer set search_path = public stable as $$
declare c record;
begin
  select * into c from clients where token = tok;
  if not found then return null; end if;
  return json_build_object(
    'client', c.name,
    'brands', coalesce((select json_agg(json_build_object('id', b.id, 'name', b.name) order by b.name)
                          from brands b where b.client_id = c.id and b.status = 'live' and b.trashed_at is null), '[]'::json),
    'messages', coalesce((select json_agg(m order by m.created_at) from (
         select id, created_at, from_client, sender_name, category, body, files, brand_id
           from messages
          where client_id = c.id and kind = 'client' and internal = false and created_at > now() - interval '90 days'
          order by created_at desc limit 200) m), '[]'::json));
end $$;

create or replace function client_msg_send(tok text, msg text, bid uuid default null, cat text default null, fl jsonb default '[]'::jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare c record; b uuid; r messages;
begin
  select * into c from clients where token = tok;
  if not found then raise exception 'This link is not valid'; end if;
  if (select count(*) from messages where client_id = c.id and from_client and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'That is a lot of messages in a short time. Please wait a little and try again.'; end if;
  b := null;
  if bid is not null and exists (select 1 from brands x where x.id = bid and x.client_id = c.id) then b := bid; end if;
  if fl is null or jsonb_typeof(fl) <> 'array' then fl := '[]'::jsonb; end if;
  if exists (select 1 from jsonb_array_elements(fl) e where coalesce(left(e ->> 'd', 5), '') <> 'data:') then
    raise exception 'That attachment cannot be sent'; end if;
  insert into messages (kind, client_id, client_name, brand_id, sender_name, from_client, category, body, files)
  values ('client', c.id, c.name, b, c.name, true, coalesce(cat, ''), coalesce(msg, ''), fl)
  returning * into r;
  return json_build_object('id', r.id, 'created_at', r.created_at, 'from_client', true, 'sender_name', r.sender_name,
                           'category', r.category, 'body', r.body, 'files', r.files, 'brand_id', r.brand_id);
end $$;

grant execute on function msg_clear(), msg_brand_ok(uuid), msg_client_ok(uuid, uuid), msg_people(), my_perms() to authenticated;
grant execute on function msg_guess_cat(text) to authenticated, anon;
grant execute on function client_msgs(text), client_msg_send(text, text, uuid, text, jsonb) to anon, authenticated;

-- 6. Messages older than 90 days are deleted every night (and are never shown after 90 days even before that)
create or replace function msg_purge() returns void
language sql security definer set search_path = public as $$
  delete from messages where created_at < now() - interval '90 days'
$$;
do $$ begin perform cron.unschedule('msg-purge'); exception when others then null; end $$;
select cron.schedule('msg-purge', '41 0 * * *', 'select msg_purge()');
