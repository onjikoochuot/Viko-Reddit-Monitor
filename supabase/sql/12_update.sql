-- Update 12: client view
-- 1. Suggestions can only be sent on drafts (items not published yet).
-- 2. The client view also receives the Reddit title and the date an item was last verified, for the Live cards.
-- Safe to run more than once.
create or replace function client_suggest(tok text, pid uuid, note text, who text) returns void
language sql security definer set search_path = public as $$
  insert into suggestions (brand_id, piece_id, note, who)
  select p.brand_id, p.id, left(note, 2000), left(coalesce(who, ''), 100)
  from pieces p join brands b on b.id = p.brand_id join clients c on c.id = b.client_id
  where p.id = pid and c.token = tok and b.status = 'live' and p.status = 'todo' and length(trim(coalesce(note, ''))) > 0
$$;

create or replace function client_brand(tok text, bid uuid) returns json
language sql security definer set search_path = public as $$
  select json_build_object('brand', b.name, 'client', c.name, 'pieces', coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'kind', p.kind, 'ptitle', p.ptitle, 'body', p.body, 'links', p.links,
      'title', p.title, 'vat', p.last_check,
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
grant execute on function client_suggest(text, uuid, text, text), client_brand(text, uuid) to anon, authenticated;
