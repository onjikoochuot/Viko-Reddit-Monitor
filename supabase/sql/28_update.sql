-- Update 28: the checker always answers Live or Deleted, with proof whenever there is any
-- 1) Remembers which Reddit account posted each comment (the checker learns it by itself, or you set it
--    under More > Reddit account). The checker then also looks at that account's own list of comments.
alter table pieces add column if not exists author text;

-- 2) Comments marked "Deleted" in the last 120 days get a fresh check with the new rules.
--    With proof they stay Deleted; found again they go to Live. With no proof either way they get their
--    last proven answer: Live if they were ever confirmed live, otherwise Deleted.
update pieces
   set status = 'checking',
       next_check = now(),
       hist = coalesce(hist, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
                't', (extract(epoch from now()) * 1000)::bigint, 's', 'checking', 'm', 'fresh check (update 28)'))
 where status = 'removed'
   and kind = 'comment'
   and url is not null
   and coalesce(published_at, now()) > now() - interval '120 days'
   and coalesce(hist -> -1 ->> 'm', '') <> 'by hand';

select count(*) as comments_getting_a_fresh_check from pieces where status = 'checking' and next_check <= now();
