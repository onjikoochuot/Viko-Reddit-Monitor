-- 42: always full Reddit links.
--   comment: https://www.reddit.com/r/<sub>/comments/<post_id>/comment/<comment_id>/
--   post:    https://www.reddit.com/r/<sub>/comments/<post_id>/<slug>/
-- Drops ?utm… and #…, turns old./np./m./new. into www., turns the old comment form (/comments/<post>/<slug>/<comment>)
-- into the comment form. Share links (/r/x/s/…, redd.it/…) are left for the Reddit API to open (website and checker).
-- The guards (pieces_url_guard, piece_link_kind_t, piece_dedupe_t) keep working: the ids in a link never change.
create or replace function rl_full(u text) returns text language plpgsql immutable as $$
declare x text := btrim(u); m text[];
begin
  if x is null or x = '' then return u; end if;
  if x ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then x := 'https://' || x; end if;
  if x !~* '^https?://([a-z0-9-]+\.)?reddit\.com/' then return x; end if;
  x := regexp_replace(x, '[?#].*$', '');
  x := regexp_replace(x, '^https?://([a-z0-9-]+\.)?reddit\.com', 'https://www.reddit.com', 'i');
  if x ~* '^https://www\.reddit\.com/(r|u|user)/[^/]+/s/[a-z0-9]+' then return x; end if; -- a share link: opened later
  m := regexp_match(x, '^https://www\.reddit\.com/r/([^/]+)/comments/([a-z0-9]+)(?:/([^/]*))?(?:/([a-z0-9]+))?', 'i');
  if m is null then return x; end if;
  if m[4] is not null then return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/comment/' || lower(m[4]) || '/'; end if;
  if m[3] is not null and m[3] <> '' and lower(m[3]) <> 'comment' then return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/' || m[3] || '/'; end if;
  return 'https://www.reddit.com/r/' || m[1] || '/comments/' || lower(m[2]) || '/';
end $$;

create or replace function pieces_url_guard() returns trigger language plpgsql as $$
begin
  if new.url is null or btrim(new.url) = '' then return new; end if;
  if tg_op = 'UPDATE' and new.url is not distinct from old.url then return new; end if;
  new.url := btrim(new.url);
  if new.url ~* '^(www\.|old\.|new\.|np\.|m\.)?(reddit\.com|redd\.it)/' then new.url := 'https://' || new.url; end if;
  if new.url !~* '^https?://[^/\s]*(reddit\.com|redd\.it)(/|$)' then
    raise exception 'That is not a Reddit link. Paste the full link that starts with https://www.reddit.com/';
  end if;
  new.url := rl_full(new.url);
  return new;
end $$;

create or replace function rl_thread_full() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'tasks' then
    if new.thread is not null and new.thread ~* 'reddit\.com|redd\.it' then new.thread := rl_full(new.thread); end if;
  else
    if new.thread_url is not null and new.thread_url ~* 'reddit\.com|redd\.it' then new.thread_url := rl_full(new.thread_url); end if;
  end if;
  return new;
end $$;
drop trigger if exists tasks_thread_full on tasks;
create trigger tasks_thread_full before insert or update of thread on tasks for each row execute function rl_thread_full();
drop trigger if exists drafts_thread_full on reddit_drafts;
create trigger drafts_thread_full before insert or update of thread_url on reddit_drafts for each row execute function rl_thread_full();

-- One-time fix of existing links (run 2026-12-11): 100 work links and 720 thread links rewritten, 0 failed, 0 removed.
-- do $$ ... update pieces set url = rl_full(url) ...; update tasks set thread = rl_full(thread) ... $$;
