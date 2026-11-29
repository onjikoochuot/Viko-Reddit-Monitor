-- =====================================================================
-- Reddit Monitor - update 7: invoices, better payments, jobs (hours-only work)
-- Run ONCE in Supabase > SQL Editor, after update 6. Safe to run again.
-- =====================================================================

-- 1. Payments: a payment can belong to an invoice, and can be a "write-off"
--    (the client will never pay this part, so it stops showing as owed)
alter table payments add column if not exists kind text not null default 'payment';
alter table payments add column if not exists invoice_id uuid;
alter table payments add column if not exists ref text;
alter table payments drop constraint if exists payments_kind_check;
alter table payments add constraint payments_kind_check check (kind in ('payment','writeoff'));

-- 2. Jobs: work priced by hours or a flat fee, not by posts and comments
create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid, client_name text,
  brand_id uuid,  brand_name text,
  title text not null,
  mode text not null default 'hours',        -- hours = fixed hours, flat = fixed price, worked = bill the hours I log
  hours numeric(8,2),                        -- agreed hours (mode hours)
  rate numeric(12,2),                        -- price per hour; empty = use the hourly price list
  amount numeric(12,2),                      -- agreed price (mode flat)
  status text not null default 'open',       -- open, done, cancelled
  count_on text not null default 'done',     -- done = counts as earned when marked done, start = counts from its start date
  start_on date, due_on date, done_on date,
  note text,
  created_at timestamptz not null default now()
);
alter table jobs drop constraint if exists jobs_mode_check;
alter table jobs add constraint jobs_mode_check check (mode in ('hours','flat','worked'));
alter table jobs drop constraint if exists jobs_status_check;
alter table jobs add constraint jobs_status_check check (status in ('open','done','cancelled'));
alter table jobs drop constraint if exists jobs_count_on_check;
alter table jobs add constraint jobs_count_on_check check (count_on in ('done','start'));

alter table time_entries add column if not exists job_id uuid;
alter table time_entries drop constraint if exists time_entries_job_fk;
alter table time_entries add constraint time_entries_job_fk foreign key (job_id) references jobs(id) on delete cascade;

-- 3. Invoices
create sequence if not exists invoice_no_seq;
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  number text,
  client_id uuid, client_name text,
  brand_ids uuid[], brand_names text,
  period_from date, period_to date,
  issued_on date not null default current_date,
  due_on date,
  total numeric(12,2) not null default 0,
  currency text,
  lines jsonb not null default '[]'::jsonb,   -- a copy of what was billed, so it never changes later
  note text,
  cancelled boolean not null default false,
  closed_at timestamptz,                      -- set when paid, written off or cancelled; starts the auto-delete clock
  created_at timestamptz not null default now()
);
create unique index if not exists invoices_number_u on invoices(number);

alter table payments drop constraint if exists payments_invoice_fk;
alter table payments add constraint payments_invoice_fk foreign key (invoice_id) references invoices(id) on delete set null;

create or replace function invoices_bu() returns trigger
language plpgsql security definer set search_path = public as $$
declare s numeric;
begin
  if tg_op = 'INSERT' and (new.number is null or new.number = '') then
    new.number := 'INV-' || lpad(nextval('invoice_no_seq')::text, 4, '0');
  end if;
  select coalesce(sum(amount), 0) into s from payments where invoice_id = new.id;
  if new.cancelled or (new.total > 0 and s >= new.total - 0.004) then
    new.closed_at := coalesce(new.closed_at, now());
  else
    new.closed_at := null;
  end if;
  return new;
end $$;
drop trigger if exists invoices_bu_t on invoices;
create trigger invoices_bu_t before insert or update on invoices for each row execute function invoices_bu();

-- when a payment is added, changed or removed, re-check the invoice it belongs to
create or replace function payments_inv_t() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.invoice_id is not null then
    update invoices set total = total where id = old.invoice_id;
  end if;
  if tg_op in ('INSERT','UPDATE') and new.invoice_id is not null then
    update invoices set total = total where id = new.invoice_id;
  end if;
  return null;
end $$;
drop trigger if exists payments_inv on payments;
create trigger payments_inv after insert or update or delete on payments for each row execute function payments_inv_t();

-- 4. Admin-only access
alter table jobs     enable row level security;
alter table invoices enable row level security;
drop policy if exists jobs_admin on jobs;     create policy jobs_admin on jobs         for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists inv_admin  on invoices; create policy inv_admin  on invoices     for all to authenticated using (is_admin()) with check (is_admin());

-- 5. Settings (only added if missing)
insert into app_settings (k, v) values
  ('invoice_auto_delete_on', 'true'),
  ('invoice_delete_days',    '30'),
  ('invoice_due_days',       '14'),
  ('biz_name',               '"Viko Marketing Agency"'),
  ('pay_info',               '""')
on conflict (k) do nothing;

-- 6. Automatic invoice clean-up: closed invoices (paid, written off or cancelled) are deleted
--    N days after they closed. Open invoices are never deleted automatically.
--    Payments stay in your records either way, so your totals never change.
create or replace function invoice_cleanup() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; d int; on_ boolean;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'no'; end if;
  select coalesce((select (v #>> '{}')::boolean from app_settings where k = 'invoice_auto_delete_on'), true) into on_;
  d := greatest(setting_int('invoice_delete_days', 30), 1);
  if on_ then
    delete from invoices where closed_at is not null and closed_at < now() - make_interval(days => d);
    get diagnostics n = row_count;
  end if;
  return n;
end $$;
revoke execute on function invoice_cleanup() from public, anon;
grant execute on function invoice_cleanup() to authenticated;

create or replace function housekeeping() returns json
language plpgsql security definer set search_path = public as $$
declare a int; pg json; tr int; inv int; r json;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'no'; end if;
  a := auto_archive(); pg := purge_trash(); tr := trim_history(); inv := invoice_cleanup();
  r := json_build_object('at', now(), 'archived', a, 'purged', pg, 'trimmed', tr, 'invoices', inv);
  insert into app_settings (k, v) values ('last_housekeeping', r::jsonb) on conflict (k) do update set v = excluded.v;
  return r;
end $$;
revoke execute on function housekeeping() from public, anon;
grant execute on function housekeeping() to authenticated;
