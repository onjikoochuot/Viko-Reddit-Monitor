-- Update 18: Reddit work (drafting for a brand) + brand-based searches
-- Adds: brand profile (keywords, communities, wording), drafts for posts and comments, and a brand on each search.
-- Admin only. Safe to run more than once.
create table if not exists brand_profiles (
  brand_id uuid primary key references brands(id) on delete cascade,
  website text,
  about text,
  audience text,
  wording text,          -- approved wording and things never to say
  notes text,
  keywords jsonb not null default '[]'::jsonb,
  subs jsonb not null default '[]'::jsonb,
  avoid jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table brand_profiles enable row level security;
drop policy if exists bp_all on brand_profiles;
create policy bp_all on brand_profiles for all to authenticated using (is_admin()) with check (is_admin());

create table if not exists reddit_drafts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  brand_id uuid not null references brands(id) on delete cascade,
  kind text not null check (kind in ('post','comment')),
  seq int not null default 0,
  sub text,
  thread_url text,        -- comments: the post being answered
  thread_title text,
  thread_body text,
  title text,             -- posts
  body text,              -- post body, or the comment text
  first_comment text,     -- posts: optional first comment
  topics jsonb not null default '[]'::jsonb,
  angle text,
  mention text not null default 'natural',
  status text not null default 'draft' check (status in ('draft','review','approved','pushed','archived')),
  notes text,
  checks jsonb not null default '{}'::jsonb,
  find_id uuid,
  inspired_by jsonb not null default '[]'::jsonb,
  task_id uuid references tasks(id) on delete set null,
  approved_at timestamptz,
  pushed_at timestamptz,
  history jsonb not null default '[]'::jsonb
);
create index if not exists reddit_drafts_brand_idx on reddit_drafts(brand_id, status);
alter table reddit_drafts enable row level security;
drop policy if exists rd_all on reddit_drafts;
create policy rd_all on reddit_drafts for all to authenticated using (is_admin()) with check (is_admin());

alter table find_jobs add column if not exists brand_id uuid references brands(id) on delete set null;
