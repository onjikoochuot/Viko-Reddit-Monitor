-- Update 13: previews everywhere
-- 1. The checker can now save a short snippet of the live text from Reddit, so items added as a link only still get a preview.
-- 2. The client view also receives that snippet.
-- Run update 12 first. Safe to run more than once.
alter table pieces add column if not exists snip text;

-- the old 7-value version is replaced by one that also accepts the snippet (older checkers keep working)
drop function if exists checker_report(text, uuid, text, int, int, text, text);
create or replace function checker_report(k text, pid uuid, st text, sc int, rp int, ttl text, msg text, snip text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces; stg int; offs int[] := array[1,30,60,480]; nowms bigint := (extract(epoch from now())*1000)::bigint;
begin
  if k is distinct from (select v from app_secret where app_secret.k = 'checker') then raise exception 'no'; end if;
  select * into p from pieces where id = pid;
  if p.id is null or p.status not in ('checking','live') then return; end if;
  if st = 'error' then
    update pieces set last_check = now(), next_check = now() + interval '10 minutes',
      hist = (coalesce(hist,'[]'::jsonb) || jsonb_build_object('t', nowms, 's', 'error', 'm', left(coalesce(msg,''), 60)))
    where id = pid;
  elsif st in ('live','removed') then
    stg := p.stage + 1;
    update pieces set status = st, stage = stg, last_check = now(),
      score = coalesce(sc, score), replies = coalesce(rp, replies), title = coalesce(ttl, title),
      snip = coalesce(left(nullif(trim(coalesce(checker_report.snip,'')), ''), 400), pieces.snip),
      hist = (coalesce(hist,'[]'::jsonb) || jsonb_build_object('t', nowms, 's', st)),
      next_check = case when st = 'removed' then null
                        when stg < 4 then p.published_at + (offs[stg+1] || ' minutes')::interval
                        else now() + interval '1 day' end
    where id = pid;
  end if;
end $$;
grant execute on function checker_report(text, uuid, text, int, int, text, text, text) to anon, authenticated;

create or replace function client_brand(tok text, bid uuid) returns json
language sql security definer set search_path = public as $$
  select json_build_object('brand', b.name, 'client', c.name, 'pieces', coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'kind', p.kind, 'ptitle', p.ptitle, 'body', p.body, 'links', p.links,
      'title', p.title, 'vat', p.last_check, 'snip', p.snip,
      'att', (select coalesce(json_agg(json_build_object('n', a->>'n', 't', a->>'t')), '[]'::json) from jsonb_array_elements(p.att) a),
      'url', p.url, 'at', p.published_at, 'status', p.status, 'score', p.score, 'replies', p.replies,
      'task', t.label, 'sub', t.sub, 'thread', t.thread, 'task_kind', t.kind, 'task_seq', t.seq,
      'post_url', case when p.kind = 'post' then p.url
                       else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
      'sugg', (select coalesce(json_agg(json_build_object('note', s.note, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]'::json)
               from suggestions s where s.piece_id = p.id)
    ) order by t.created_at, p.sort)
    from pieces p join tasks t on t.id = p.task_id
    where p.brand_id = b.id and t.trashed_at is null), '[]'::json))
  from brands b join clients c on c.id = b.client_id
  where c.token = tok and b.id = bid and b.status = 'live' and b.trashed_at is null
$$;
grant execute on function client_brand(text, uuid) to anon, authenticated;
