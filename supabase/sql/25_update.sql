-- Update 25: a fresh check for work that may have been wrongly marked "Deleted"
-- Run it once, AFTER the new reddit-api function is deployed. Safe to run again.
--
-- 1) Share links (reddit.com/r/name/s/AbC123) marked Deleted go back to "Being confirmed"
--    and are checked again straight away. The new checker finds them by their words and
--    saves the full link, so this cannot happen to them again.
update pieces
   set status = 'checking',
       next_check = now(),
       hist = coalesce(hist, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
                't', (extract(epoch from now()) * 1000)::bigint, 's', 'checking', 'm', 'fresh check (update 25)'))
 where status = 'removed'
   and url is not null
   and url ~* '(/s/[A-Za-z0-9]+/?$|redd\.it/|reddit\.app\.link/)';

-- 2) Everything else marked Deleted in the last 120 days is checked again now.
--    It stays Deleted if it really is deleted, and goes back to Live if it is not.
update pieces
   set next_check = now(),
       hist = coalesce(hist, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
                't', (extract(epoch from now()) * 1000)::bigint, 's', 'checking', 'm', 'fresh check (update 25)'))
 where status = 'removed'
   and url is not null
   and coalesce(published_at, now()) > now() - interval '120 days';

-- How many are waiting for their fresh check (the checker does about 50 a minute):
select count(*) as waiting_for_a_fresh_check from pieces where next_check <= now() and url is not null;
