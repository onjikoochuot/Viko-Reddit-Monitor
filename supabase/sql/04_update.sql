-- SUPERSEDED: supabase_update_6.sql already does everything in this file (and fixes number reuse). If you have not run this one, skip it. Do NOT run it after update 6.
-- Reddit Monitor: UPDATE 4 (run once, after updates 1, 2 and 3)
-- Gives every task a permanent number inside its category (Post 1, Post 2, Comment 1 ...).
-- Everyone (admin, team members, clients, open links) sees the SAME numbers, and a number is never reused.
-- Supabase: SQL Editor > New snippet > paste everything > Run.

alter table tasks add column if not exists kind text check (kind in ('post','comment'));
alter table tasks add column if not exists seq int;

-- Number the tasks you already have (oldest first)
with k as (
  select t.id, t.brand_id, t.created_at,
         case when exists (select 1 from pieces p where p.task_id = t.id and p.kind = 'post') then 'post' else 'comment' end as kd
  from tasks t where t.seq is null
), n as (
  select id, kd, coalesce((select max(x.seq) from tasks x where x.brand_id = k.brand_id and x.kind = k.kd), 0)
         + row_number() over (partition by brand_id, kd order by created_at, id) as sq
  from k
)
update tasks t set kind = n.kd, seq = n.sq from n where n.id = t.id;

-- New tasks get the next number automatically
create or replace function tasks_number() returns trigger
language plpgsql as $$
begin
  new.kind := coalesce(new.kind, 'comment');
  new.seq := coalesce((select max(x.seq) from tasks x where x.brand_id = new.brand_id and x.kind = new.kind), 0) + 1;
  return new;
end $$;
drop trigger if exists tasks_number_t on tasks;
create trigger tasks_number_t before insert on tasks for each row execute function tasks_number();

-- Open work links and the client portal also return the numbers
create or replace function open_brand(tok text) returns json
language sql security definer set search_path = public as $$
  select json_build_object(
    'brand', json_build_object('id', b.id, 'name', b.name),
    'tasks', coalesce((select json_agg(json_build_object('id', t.id, 'label', t.label, 'sub', t.sub, 'thread', t.thread, 'kind', t.kind, 'seq', t.seq, 'brand_id', t.brand_id) order by t.created_at)
                         from tasks t where t.brand_id = b.id), '[]'::json),
    'pieces', coalesce((select json_agg(row_to_json(p) order by p.sort)
                         from pieces p where p.brand_id = b.id), '[]'::json))
  from brands b where b.open_token = tok and b.access = 'open' and b.status = 'live'
$$;

create or replace function client_brand(tok text, bid uuid) returns json
language sql security definer set search_path = public as $$
  select json_build_object('brand', b.name, 'client', c.name, 'pieces', coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'kind', p.kind, 'ptitle', p.ptitle, 'body', p.body, 'links', p.links,
      'att', (select coalesce(json_agg(json_build_object('n', a->>'n', 't', a->>'t')), '[]'::json) from jsonb_array_elements(p.att) a),
      'url', p.url, 'at', p.published_at, 'status', p.status, 'score', p.score, 'replies', p.replies,
      'task', t.label, 'sub', t.sub, 'thread', t.thread, 'task_kind', t.kind, 'task_seq', t.seq,
      'post_url', case when p.kind = 'post' then p.url
                       else coalesce((select pp.url from pieces pp where pp.task_id = p.task_id and pp.kind = 'post' and pp.url is not null limit 1), t.thread) end,
      'sugg', (select coalesce(json_agg(json_build_object('note', s.note, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]'::json)
               from suggestions s where s.piece_id = p.id)
    ) order by t.created_at, p.sort)
    from pieces p join tasks t on t.id = p.task_id
    where p.brand_id = b.id), '[]'::json))
  from brands b join clients c on c.id = b.client_id
  where c.token = tok and b.id = bid and b.status = 'live'
$$;

grant execute on function open_brand(text), client_brand(text, uuid) to anon, authenticated;
