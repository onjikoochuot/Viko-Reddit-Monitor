-- Update 26: a comment task only accepts a comment link, a post task only accepts a post link.
-- This is the safety net in the database, so it holds for everyone and every way a link is saved
-- (Done, Fix link, Change link, Upload work done). Short links are checked by the website
-- with the Reddit API before they are saved. Links already saved are not touched.
-- Safe to run more than once.

create or replace function piece_link_kind() returns trigger
language plpgsql as $$
declare is_c boolean; is_p boolean;
begin
  if new.url is null or new.url = '' or new.url is not distinct from old.url then return new; end if;
  is_c := new.url ~* 'reddit\.com/r/[^/]+/comments/[a-z0-9]+/[^/?#]*/[a-z0-9]+';
  is_p := (not is_c) and new.url ~* 'reddit\.com/r/[^/]+/comments/[a-z0-9]+';
  if new.kind = 'comment' and is_p then
    raise exception 'This task is a COMMENT, but that is the link of a post. Open your comment on Reddit, press Share under the comment, then Copy link, and paste that link.';
  end if;
  if new.kind = 'post' and is_c then
    raise exception 'This task is a POST, but that is the link of a comment. Open your post on Reddit, press Share, then Copy link, and paste that link.';
  end if;
  return new;
end $$;

drop trigger if exists piece_link_kind_t on pieces;
create trigger piece_link_kind_t before update of url on pieces
  for each row execute function piece_link_kind();
