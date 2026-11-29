-- Update 14: "Make reports" (admin only)
-- Stores report requests and the finished PDFs. Only admins can see or change them.
-- Safe to run more than once.
create table if not exists report_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid,
  title text not null,
  brand_name text,
  keyword text not null default '',
  source text not null default 'brand' check (source in ('brand','upload')),
  range_label text,
  layout text not null default 'modern' check (layout in ('modern','classic')),
  pairs jsonb not null default '[]'::jsonb,        -- [{post, comment, sub}]
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  total int not null default 0,
  progress int not null default 0,
  included int not null default 0,
  skipped jsonb not null default '[]'::jsonb,      -- [{comment, reason}]
  note text,                                       -- latest progress line or error
  file_path text,
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists report_jobs_status_idx on report_jobs(status, created_at);
alter table report_jobs enable row level security;
drop policy if exists rj_all on report_jobs;
create policy rj_all on report_jobs for all to authenticated using (is_admin()) with check (is_admin());

-- private storage for the PDFs: only admins can read them
insert into storage.buckets (id, name, public) values ('reports', 'reports', false) on conflict (id) do nothing;
drop policy if exists reports_admin_read on storage.objects;
create policy reports_admin_read on storage.objects for select to authenticated using (bucket_id = 'reports' and is_admin());
drop policy if exists reports_admin_delete on storage.objects;
create policy reports_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'reports' and is_admin());
