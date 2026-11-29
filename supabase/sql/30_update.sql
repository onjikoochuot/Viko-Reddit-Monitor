-- 30_update.sql  (safe to run more than once; adds only, removes nothing)
-- Paste into Supabase > SQL Editor > New query > Run.

-- 1 ------------------------------------------------------------------------------------------------
-- Reddit work drafts: a post can have several comments that go under it (before, only one "first comment").
-- first_comment stays and keeps holding comment 1, so older copies of the website and the report worker still work.
alter table reddit_drafts add column if not exists comments jsonb not null default '[]'::jsonb;
update reddit_drafts set comments = jsonb_build_array(first_comment)
 where kind = 'post' and coalesce(btrim(first_comment), '') <> '' and comments = '[]'::jsonb;

-- 2 ------------------------------------------------------------------------------------------------
-- Saved links must be web links. A link like "javascript:...reddit.com/r/..." passed the old checks and could run
-- code when someone clicked it. Only checked when a link is added or changed, so existing rows and the checker
-- carry on as before. A link without https:// gets it added.
create or replace function pieces_url_guard() returns trigger
language plpgsql as $$
begin
  if new.url is null or btrim(new.url) = '' then return new; end if;
  if tg_op = 'UPDATE' and new.url is not distinct from old.url then return new; end if;
  new.url := btrim(new.url);
  if new.url ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then new.url := 'https://' || new.url; end if;
  if new.url !~* '^https?://[^/\s]*(reddit\.com|redd\.it)(/|$)' then
    raise exception 'That is not a Reddit link. Paste the full link that starts with https://www.reddit.com/';
  end if;
  return new;
end $$;
drop trigger if exists pieces_url_guard on pieces;
create trigger pieces_url_guard before insert or update of url on pieces
  for each row execute function pieces_url_guard();
