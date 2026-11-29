-- Reddit Monitor: UPDATE 6 (run once, after updates 1, 2, 3 and 5; it already includes update 4, so skip update 4)
-- Adds: Archive, Trash (kept 40 days), automatic clean-up, permanent task numbers that are
-- never reused, optional deadlines, and the admin-only Earnings tables.
-- Supabase: SQL Editor > New snippet > paste everything > Run.  Safe to run twice.

-- 1. Archive, trash and deadline columns ---------------------------------------------------
alter table tasks  add column if not exists archived_at timestamptz;
alter table tasks  add column if not exists trashed_at  timestamptz;
alter table tasks  add column if not exists due_on      date;
alter table tasks  add column if not exists keep        boolean not null default false;
alter table brands add column if not exists archived_at timestamptz;
alter table brands add column if not exists trashed_at  timestamptz;
alter table brands add column if not exists due_on      date;
create index if not exists tasks_trashed on tasks (trashed_at) where trashed_at is not null;
create index if not exists tasks_archived on tasks (archived_at) where archived_at is not null;

-- 1b. Task number columns (this is what update 4 used to add; included here so you can skip update 4)
alter table tasks add column if not exists kind text check (kind in ('post','comment'));
alter table tasks add column if not exists seq int;
with k as (
  select t.id, t.brand_id, t.created_at,
         case when exists (select 1 from pieces p where p.task_id = t.id and p.kind = 'post') then 'post' else 'comment' end as kd
  from tasks t where t.seq is null
), n as (
  select id, kd, coalesce((select max(x.seq) from tasks x where x.brand_id = k.brand_id and x.kind = k.kd), 0)
         + row_number() over (partition by brand_id, kd order by created_at, id) as sq
  from k
)
update tasks t set kind = n.kd, seq = n.sq from n where n.id = t.id;

-- 2. Task numbers are never reused, even after something is purged -----------------------
create table if not exists task_counters (
  brand_id uuid not null references brands(id) on delete cascade,
  kind text not null,
  last int not null default 0,
  primary key (brand_id, kind)
);
alter table task_counters enable row level security;   -- no policies: only the trigger below touches it
insert into task_counters (brand_id, kind, last)
  select brand_id, kind, max(seq) from tasks where seq is not null and kind is not null group by brand_id, kind
  on conflict (brand_id, kind) do update set last = greatest(task_counters.last, excluded.last);

create or replace function tasks_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  new.kind := coalesce(new.kind, 'comment');
  insert into task_counters (brand_id, kind, last)
    values (new.brand_id, new.kind, coalesce((select max(x.seq) from tasks x where x.brand_id = new.brand_id and x.kind = new.kind), 0) + 1)
  on conflict (brand_id, kind) do update set last = task_counters.last + 1
  returning last into n;
  new.seq := n;
  return new;
end $$;
drop trigger if exists tasks_number_t on tasks;
create trigger tasks_number_t before insert on tasks for each row execute function tasks_number();

-- 3. Settings ----------------------------------------------------------------------------
create table if not exists app_settings (k text primary key, v jsonb not null);
alter table app_settings enable row level security;
drop policy if exists st_admin on app_settings;
create policy st_admin on app_settings for all to authenticated using (is_admin()) with check (is_admin());
insert into app_settings (k, v) values
  ('auto_archive_on',   'true'),
  ('auto_archive_days', '30'),
  ('trash_days',        '40'),
  ('trim_days',         '90'),
  ('currency',          '"USD"'),
  ('count_mode',        '"published"'),
  ('monthly_goal',      '0')
on conflict (k) do nothing;

create or replace function setting_int(key text, dflt int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (v #>> '{}')::int from app_settings where k = key), dflt)
$$;

-- 4. Earnings tables (admin only). Money history is kept even after work is purged -------
create table if not exists rates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid,                 -- set = price for one client
  brand_id uuid,                  -- set = price for one brand (wins over client and default)
  unit text not null,             -- post, comment, task, brand, month, hour, upvote
  amount numeric(12,2) not null check (amount >= 0),
  starts_on date,                 -- empty = from the beginning
  until_on date,                  -- empty = no end (used for monthly fees)
  counts text,                    -- empty = follow the default; all = every published item; live = only confirmed live; notdel = live or still confirming
  min_days int,                   -- count an item only after it stayed up this many days
  hours_qty numeric(8,2),         -- scheduled hours (hour prices only) ...
  hours_per text,                 -- ... per day, week or month
  days_per_week numeric(3,1),     -- used when hours are per day
  note text,
  created_at timestamptz not null default now()
);
-- Safe if you ran an older copy of this file: add the newer columns and widen the rules
alter table rates add column if not exists counts text;
alter table rates add column if not exists min_days int;
alter table rates add column if not exists hours_qty numeric(8,2);
alter table rates add column if not exists hours_per text;
alter table rates add column if not exists days_per_week numeric(3,1);
alter table rates drop constraint if exists rates_unit_check;
alter table rates add constraint rates_unit_check check (unit in ('post','comment','task','brand','month','hour','upvote'));
alter table rates drop constraint if exists rates_counts_check;
alter table rates add constraint rates_counts_check check (counts is null or counts in ('all','live','notdel'));
alter table rates drop constraint if exists rates_hours_per_check;
alter table rates add constraint rates_hours_per_check check (hours_per is null or hours_per in ('day','week','month'));
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid, client_name text,
  brand_id uuid,  brand_name text,
  paid_on date not null default current_date,
  amount numeric(12,2) not null check (amount > 0),
  method text, note text,
  created_at timestamptz not null default now()
);
create table if not exists time_entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid, client_name text,
  brand_id uuid,  brand_name text,
  work_date date not null default current_date,
  hours numeric(6,2) not null check (hours > 0),
  rate numeric(12,2),             -- empty = use the hourly price that applies
  note text,
  created_at timestamptz not null default now()
);
-- Published work is copied here just before it is deleted for good, so earnings never shrink
create table if not exists earn_bank (
  piece_id uuid primary key,
  task_id uuid, brand_id uuid, brand_name text, client_id uuid, client_name text,
  kind text, task_kind text, task_seq int, published_at timestamptz, status text,
  banked_at timestamptz not null default now()
);
alter table rates        enable row level security;
alter table payments     enable row level security;
alter table time_entries enable row level security;
alter table earn_bank    enable row level security;
drop policy if exists r_admin  on rates;        create policy r_admin  on rates        for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists pay_admin on payments;    create policy pay_admin on payments    for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists te_admin on time_entries; create policy te_admin on time_entries for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists eb_admin on earn_bank;    create policy eb_admin on earn_bank    for all to authenticated using (is_admin()) with check (is_admin());

create or replace function bank_task_pieces() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into earn_bank (piece_id, task_id, brand_id, brand_name, client_id, client_name, kind, task_kind, task_seq, published_at, status)
  select p.id, old.id, old.brand_id, b.name, c.id, c.name, p.kind, old.kind, old.seq, p.published_at, p.status
    from pieces p left join brands b on b.id = old.brand_id left join clients c on c.id = b.client_id
   where p.task_id = old.id and p.url is not null and p.published_at is not null
  on conflict (piece_id) do nothing;
  return old;
end $$;
drop trigger if exists tasks_bank_t on tasks;
create trigger tasks_bank_t before delete on tasks for each row execute function bank_task_pieces();

create or replace function bank_brand_pieces() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into earn_bank (piece_id, task_id, brand_id, brand_name, client_id, client_name, kind, task_kind, task_seq, published_at, status)
  select p.id, t.id, old.id, old.name, c.id, c.name, p.kind, t.kind, t.seq, p.published_at, p.status
    from pieces p join tasks t on t.id = p.task_id left join clients c on c.id = old.client_id
   where p.brand_id = old.id and p.url is not null and p.published_at is not null
  on conflict (piece_id) do nothing;
  return old;
end $$;
drop trigger if exists brands_bank_t on brands;
create trigger brands_bank_t before delete on brands for each row execute function bank_brand_pieces();

-- 5. Who can see what: archived and trashed work is hidden from team members and open links --
create or replace function member_task(tid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select is_active() and exists (
    select 1 from tasks t join brands b on b.id = t.brand_id
    where t.id = tid and b.status = 'live'
      and t.archived_at is null and t.trashed_at is null and b.archived_at is null and b.trashed_at is null
      and (t.assignee = auth.uid() or (t.assignee is null and b.access = 'member' and b.assignee = auth.uid())))
$$;

create or replace function member_brand(bid uuid) returns boolean
language sql security definer set search_path = public stable as $$
  select is_active() and exists (
    select 1 from brands b where b.id = bid and b.status = 'live' and b.archived_at is null and b.trashed_at is null
      and ((b.access = 'member' and b.assignee = auth.uid())
           or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee = auth.uid()
                        and t.archived_at is null and t.trashed_at is null)))
$$;

create or replace function open_brand(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object(
    'brand', json_build_object('id', b.id, 'name', b.name, 'due_on', b.due_on),
    'tasks', coalesce((select json_agg(json_build_object('id', t.id, 'label', t.label, 'sub', t.sub, 'thread', t.thread, 'kind', t.kind, 'seq', t.seq, 'brand_id', t.brand_id, 'due_on', t.due_on) order by t.created_at)
                         from tasks t where t.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json),
    'pieces', coalesce((select json_agg(row_to_json(p) order by p.sort)
                         from pieces p join tasks t on t.id = p.task_id
                        where p.brand_id = b.id and t.archived_at is null and t.trashed_at is null), '[]'::json))
  from brands b where b.open_token = tok and b.access = 'open' and b.status = 'live'
     and b.archived_at is null and b.trashed_at is null
$$;

create or replace function open_submit(tok text, pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces p
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
    from brands b, tasks t
   where p.id = pid and p.brand_id = b.id and t.id = p.task_id and b.open_token = tok
     and b.access = 'open' and b.status = 'live' and p.url is null
     and b.archived_at is null and b.trashed_at is null and t.archived_at is null and t.trashed_at is null;
end $$;

-- Clients still see archived (finished) work, never trashed work
create or replace function client_portal(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object('client', c.name, 'brands', coalesce((
    select json_agg(json_build_object('id', b.id, 'name', b.name,
      'live',    (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'live'),
      'pending', (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'checking'),
      'todo',    (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'todo'),
      'removed', (select count(*) from pieces p join tasks t on t.id = p.task_id where p.brand_id = b.id and t.trashed_at is null and p.status = 'removed')) order by b.name)
    from brands b where b.client_id = c.id and b.status = 'live' and b.trashed_at is null), '[]'::json))
  from clients c where c.token = tok
$$;

create or replace function client_brand(tok text, bid uuid) returns json
language sql security definer set search_path = public as $$
  select json_build_object('brand', b.name, 'client', c.name, 'pieces', coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'kind', p.kind, 'ptitle', p.ptitle, 'body', p.body, 'links', p.links,
      'att', (select coalesce(json_agg(json_build_object('n', a->>'n', 't', a->>'t')), '[]'::json) from jsonb_array_elements(p.att) a),
      'url', p.url, 'at', p.published_at, 'status', p.status, 'score', p.score, 'replies', p.replies,
      'task', t.label, 'sub', t.sub, 'thread', t.thread, 'task_kind', t.kind, 'task_seq', t.seq,
      'post_url', case when p.kind = 'post' then p.url
                       else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
      'sugg', (select coalesce(json_agg(json_build_object('note', s.note, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]'::json)
               from suggestions s where s.piece_id = p.id)
    ) order by t.created_at, p.sort)
    from pieces p join tasks t on t.id = p.task_id
    where p.brand_id = b.id and t.trashed_at is null), '[]'::json))
  from brands b join clients c on c.id = b.client_id
  where c.token = tok and b.id = bid and b.status = 'live' and b.trashed_at is null
$$;

-- The Reddit checker never wastes time on trashed work
create or replace function checker_due(k text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if k is distinct from (select v from app_secret where app_secret.k = 'checker') then raise exception 'no'; end if;
  return coalesce((select json_agg(json_build_object('id', id, 'url', url, 'kind', kind))
    from (select pc.id, pc.url, pc.kind from pieces pc
          where pc.url is not null and pc.status in ('checking','live') and pc.next_check <= now()
            and exists (select 1 from tasks t join brands b on b.id = t.brand_id
                         where t.id = pc.task_id and t.trashed_at is null and b.trashed_at is null)
          order by pc.next_check limit 15) x), '[]'::json);
end $$;

grant execute on function open_brand(text), open_submit(text, uuid, text), client_portal(text), client_brand(text, uuid), checker_due(text) to anon, authenticated;

-- 6. Automatic clean-up ------------------------------------------------------------------
-- a) Finished work (everything published, still live, nothing waiting on you) moves to the Archive
create or replace function auto_archive() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; d int := greatest(setting_int('auto_archive_days', 30), 1);
begin
  if coalesce((select (v #>> '{}')::boolean from app_settings where k = 'auto_archive_on'), true) is not true then return 0; end if;
  with a as (
    update tasks t set archived_at = now()
     where t.archived_at is null and t.trashed_at is null and t.keep = false
       and exists (select 1 from pieces p where p.task_id = t.id)
       and not exists (select 1 from pieces p where p.task_id = t.id and (p.url is null or p.status in ('todo','checking','removed')))
       and not exists (select 1 from suggestions s join pieces p on p.id = s.piece_id where p.task_id = t.id and s.status = 'new')
       and (select max(p.published_at) from pieces p where p.task_id = t.id) < now() - make_interval(days => d)
    returning 1) select count(*) into n from a;
  return n;
end $$;

-- b) Trash is emptied after the hold period (never less than 40 days). The triggers above bank earnings first.
create or replace function purge_trash() returns json
language plpgsql security definer set search_path = public as $$
declare d int := greatest(setting_int('trash_days', 40), 40); nt int; nb int;
begin
  with x as (delete from tasks where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nt from x;
  with x as (delete from brands where trashed_at < now() - make_interval(days => d) returning 1) select count(*) into nb from x;
  return json_build_object('tasks', nt, 'brands', nb);
end $$;

-- c) Very old, archived work keeps its result but drops the check-by-check log (keeps the last 3 checks)
create or replace function trim_history() returns int
language plpgsql security definer set search_path = public as $$
declare n int; d int := greatest(setting_int('trim_days', 90), 30);
begin
  with u as (
    update pieces p set hist = coalesce((select jsonb_agg(e order by i) from (select e, i from jsonb_array_elements(p.hist) with ordinality x(e, i) order by i desc limit 3) s), '[]'::jsonb)
     where jsonb_array_length(p.hist) > 3
       and exists (select 1 from tasks t where t.id = p.task_id and t.archived_at is not null and t.archived_at < now() - make_interval(days => d))
    returning 1) select count(*) into n from u;
  return n;
end $$;

create or replace function housekeeping() returns json
language plpgsql security definer set search_path = public as $$
declare a int; pg json; tr int; r json;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'no'; end if;
  a := auto_archive(); pg := purge_trash(); tr := trim_history();
  r := json_build_object('at', now(), 'archived', a, 'purged', pg, 'trimmed', tr);
  insert into app_settings (k, v) values ('last_housekeeping', r::jsonb) on conflict (k) do update set v = excluded.v;
  return r;
end $$;
revoke execute on function housekeeping() from public, anon;
grant execute on function housekeeping() to authenticated;

do $$ begin perform cron.unschedule('housekeeping'); exception when others then null; end $$;
select cron.schedule('housekeeping', '17 0 * * *', 'select housekeeping()');   -- every night, 03:17 Nairobi time
