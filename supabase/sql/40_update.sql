-- 40_update.sql  Accountability partner: each plan item knows what media it carries (images, videos, other files),
-- so the instructions can say which Reddit post type to pick and how to add them.
-- Adds one column; the two functions keep their inputs and outputs (attachment lists now name the file type instead of 1).
alter table public.acc_items add column if not exists media jsonb not null default '{}';

create or replace function public.acc_data() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - interval '70 days';
begin
  if coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin') and not coalesce(is_staff(), false) then
    raise exception 'Only admins and managers can make plans'; end if;
  return jsonb_build_object(
    'now', now(),
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'paused_at',paused_at,'trashed_at',trashed_at,'archived_at',archived_at,'assignee',assignee,'rw_state',rw_state)),'[]') from brands where trashed_at is null),
    'targets', (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from acc_targets t),
    'settings', (select coalesce(jsonb_object_agg(k, v),'{}') from acc_settings),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'brand_id',brand_id,'kind',kind,'seq',seq,'sub',sub,'thread',thread,'created_at',created_at,'due_on',due_on,'archived_at',archived_at,'assignee',assignee)),'[]') from tasks where trashed_at is null),
    'pieces', (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'task_id',p.task_id,'brand_id',p.brand_id,'kind',p.kind,'ptitle',p.ptitle,'body',case when p.url is null then p.body end,'links',case when p.url is null then p.links end,
                 'att', case when p.url is null and jsonb_typeof(p.att) = 'array' then (select jsonb_agg(case when jsonb_typeof(e) = 'object' then coalesce(nullif(e->>'t',''), 'file') else 'file' end) from jsonb_array_elements(p.att) e) end,
                 'url',p.url,'published_at',p.published_at,'status',p.status,'sort',p.sort,'submitted_by',p.submitted_by,'author',p.author,
                 'hist', case when p.status = 'removed' and p.published_at > since then (select jsonb_agg(h) from jsonb_array_elements(coalesce(p.hist,'[]')) h where h->>'s' = 'removed') end)),'[]')
               from pieces p join tasks t on t.id = p.task_id where t.trashed_at is null and (p.url is null or p.published_at > since)),
    'drafts', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'brand_id',brand_id,'kind',kind,'status',status,'sub',sub,'thread_url',thread_url,'title',title,'body',body,'first_comment',first_comment,'comments',comments,'links',links,
                 'att',(case when jsonb_typeof(att) = 'array' then (select jsonb_agg(case when jsonb_typeof(e) = 'object' then coalesce(nullif(e->>'t',''), 'file') else 'file' end) from jsonb_array_elements(att) e) end),'training',training,'task_id',task_id,'created_at',created_at,'approved_at',approved_at)),'[]')
               from reddit_drafts where trashed_at is null and status = 'approved' and task_id is null and not coalesce(training,false)),
    'waiting', (select coalesce(jsonb_object_agg(brand_id, n),'{}') from (select brand_id, count(*) n from reddit_drafts where trashed_at is null and status in ('draft','review') and not coalesce(training,false) group by brand_id) w),
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'role',role,'status',status)),'[]') from profiles));
end $$;

create or replace function public.acc_save(p_day date, p_summary jsonb, p_items jsonb, p_by text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; st text;
begin
  if coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin') and not coalesce(is_staff(), false) then
    raise exception 'Only admins and managers can make plans'; end if;
  select id, status into pid, st from acc_plans where day = p_day for update;
  if st = 'pushed' then raise exception 'Today''s work was already pushed, so the plan cannot be replaced.'; end if;
  if pid is null then insert into acc_plans(day) values (p_day) returning id into pid; end if;
  delete from acc_items where plan_id = pid;
  insert into acc_items(plan_id, day, pos, part, at, brand_id, code, type, step, src, task_id, piece_id, draft_id, src_sort, seq, kind, sub, title, body, thread, post_title, links, att, media, parent_pos, account, notes, assignee)
  select pid, p_day, x.pos, x.part, x.at, x.brand_id, x.code, x.type, x.step, x.src, x.task_id, x.piece_id, x.draft_id, x.src_sort, x.seq, x.kind, x.sub, x.title, x.body, x.thread, x.post_title, coalesce(x.links,'[]'), coalesce(x.att,0), coalesce(x.media,'{}'), x.parent_pos, x.account, x.notes,
         coalesce((select t.assignee from tasks t where t.id = x.task_id), (select b.assignee from brands b where b.id = x.brand_id))
    from jsonb_to_recordset(coalesce(p_items,'[]')) as x(pos int, part int, at timestamptz, brand_id uuid, code text, type text, step int, src text, task_id uuid, piece_id uuid, draft_id uuid, src_sort int, seq int, kind text, sub text, title text, body text, thread text, post_title text, links jsonb, att int, media jsonb, parent_pos int, account text, notes text);
  update acc_plans set status = 'ready', n_items = (select count(*) from acc_items where plan_id = pid), built_at = now(), built_by = coalesce(p_by, (select name from profiles where id = auth.uid()), 'daily timer'),
    summary = p_summary, snooze_until = null where id = pid;
  return pid;
end $$;
select 'acc items know their media' as done;
