-- 33_update.sql  Saved subreddit filter sets, shared by the whole team.  (safe to run more than once; adds only)
-- A set is: a name, a choice (only these / also these / never these) and the subreddit names; for all brands or one brand.
create table if not exists sub_filter_sets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  mode text not null default 'never' check (mode in ('only', 'also', 'never')),
  subs text[] not null default '{}',
  brand_id uuid references brands(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table sub_filter_sets enable row level security;
do $$ begin
  create policy sfs_team on sub_filter_sets for all using (is_staff() or has_perm('reddit_find') or has_perm('reddit_draft')) with check (is_staff() or has_perm('reddit_find') or has_perm('reddit_draft'));
exception when duplicate_object then null; end $$;
create index if not exists sub_filter_sets_brand on sub_filter_sets (brand_id);
