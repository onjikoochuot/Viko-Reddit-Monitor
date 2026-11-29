-- Update 16: "Find posts" (admin only)
-- Stores post searches (brand keywords, dates, how many posts) and their ranked results. Only admins can see or change them.
-- Safe to run more than once.
create table if not exists find_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid,
  brand_name text not null default '',
  keywords jsonb not null default '{}'::jsonb,     -- {topics:[], brand:[], exclude:[], subs:[]}
  want int not null default 20,
  range_label text,
  date_from date,
  date_to date,
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  retry_local boolean not null default false,
  progress int not null default 0,
  found int not null default 0,
  results jsonb not null default '[]'::jsonb,      -- ranked posts
  note text,
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists find_jobs_status_idx on find_jobs(status, created_at);
alter table find_jobs enable row level security;
drop policy if exists fj_all on find_jobs;
create policy fj_all on find_jobs for all to authenticated using (is_admin()) with check (is_admin());
