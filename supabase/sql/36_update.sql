-- 36_update.sql  Accountability partner: weekly targets per brand, daily plans, settings, alert log, weekly history.
-- Adds only, removes nothing. Safe to run more than once.
-- Who sees what: admins and managers see and change everything; a team member only sees plan items given to them.

create table if not exists public.acc_settings (k text primary key, v jsonb, updated_at timestamptz default now());

create table if not exists public.acc_targets (
  brand_id uuid primary key references public.brands(id) on delete cascade,
  "on" boolean not null default true,
  code text,
  posts int not null default 0,
  cpp_min int not null default 1,
  cpp_max int not null default 2,
  comments int not null default 0,
  replies int not null default 0,
  week_start smallint not null default 1,
  days int[] not null default '{1,2,3,4,5,6}',
  start_on date,
  end_on date,
  buffer int,
  updated_at timestamptz default now(),
  updated_by uuid);

create table if not exists public.acc_plans (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  status text not null default 'ready' check (status in ('ready','pushed','closed')),
  n_items int not null default 0,
  built_at timestamptz default now(),
  built_by text,
  pushed_at timestamptz,
  pushed_by uuid,
  snooze_until timestamptz,
  summary jsonb,
  evening jsonb,
  evening_at timestamptz,
  created_at timestamptz default now());

create table if not exists public.acc_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.acc_plans(id) on delete cascade,
  day date not null,
  pos int not null,
  part int not null default 1,
  at timestamptz,
  brand_id uuid references public.brands(id) on delete cascade,
  code text,
  type text not null check (type in ('post','post_comment','comment','reply')),
  step int default 0,
  src text,
  task_id uuid,
  piece_id uuid,
  draft_id uuid,
  src_sort int default 0,
  seq int,
  kind text,
  sub text,
  title text,
  body text,
  thread text,
  post_title text,
  links jsonb default '[]',
  att int default 0,
  parent_pos int,
  account text,
  notes text,
  status text not null default 'planned' check (status in ('planned','pushed','published','live','deleted','moved')),
  assignee uuid,
  updated_at timestamptz default now());
create index if not exists acc_items_plan on public.acc_items(plan_id, pos);
create index if not exists acc_items_piece on public.acc_items(piece_id);

create table if not exists public.acc_alert_log (id bigserial primary key, at timestamptz default now(), day date not null, key text not null, title text, detail text, unique (day, key));

create table if not exists public.acc_history (
  week_start date not null, brand_id uuid not null references public.brands(id) on delete cascade,
  target jsonb, done jsonb, deleted int default 0, met boolean, updated_at timestamptz default now(),
  primary key (week_start, brand_id));

alter table public.acc_settings enable row level security;
alter table public.acc_targets enable row level security;
alter table public.acc_plans enable row level security;
alter table public.acc_items enable row level security;
alter table public.acc_alert_log enable row level security;
alter table public.acc_history enable row level security;

drop policy if exists accs_read on public.acc_settings;   create policy accs_read on public.acc_settings for select using (is_staff());
drop policy if exists accs_write on public.acc_settings;  create policy accs_write on public.acc_settings for all using (is_admin()) with check (is_admin());
drop policy if exists acct_read on public.acc_targets;    create policy acct_read on public.acc_targets for select using (is_staff());
drop policy if exists acct_write on public.acc_targets;   create policy acct_write on public.acc_targets for all using (is_admin() or (brand_ok(brand_id) and has_perm('brand_edit'))) with check (is_admin() or (brand_ok(brand_id) and has_perm('brand_edit')));
drop policy if exists accp_read on public.acc_plans;      create policy accp_read on public.acc_plans for select using (is_staff() or exists (select 1 from public.acc_items i where i.plan_id = acc_plans.id and i.assignee = auth.uid()));
drop policy if exists accp_upd on public.acc_plans;       create policy accp_upd on public.acc_plans for update using (is_staff()) with check (is_staff());
drop policy if exists acci_read on public.acc_items;      create policy acci_read on public.acc_items for select using (is_staff() or assignee = auth.uid());
drop policy if exists acci_write on public.acc_items;     create policy acci_write on public.acc_items for all using (is_staff()) with check (is_staff());
drop policy if exists accl_read on public.acc_alert_log;  create policy accl_read on public.acc_alert_log for select using (is_staff());
drop policy if exists acch_read on public.acc_history;    create policy acch_read on public.acc_history for select using (is_staff());

-- everything the planner needs in one read (staff, or the server's daily timer)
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
                 'att', case when p.url is null and jsonb_typeof(p.att) = 'array' then (select jsonb_agg(1) from jsonb_array_elements(p.att)) end,
                 'url',p.url,'published_at',p.published_at,'status',p.status,'sort',p.sort,'submitted_by',p.submitted_by,'author',p.author,
                 'hist', case when p.status = 'removed' and p.published_at > since then (select jsonb_agg(h) from jsonb_array_elements(coalesce(p.hist,'[]')) h where h->>'s' = 'removed') end)),'[]')
               from pieces p join tasks t on t.id = p.task_id where t.trashed_at is null and (p.url is null or p.published_at > since)),
    'drafts', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'brand_id',brand_id,'kind',kind,'status',status,'sub',sub,'thread_url',thread_url,'title',title,'body',body,'first_comment',first_comment,'comments',comments,'links',links,
                 'att',(case when jsonb_typeof(att) = 'array' then (select jsonb_agg(1) from jsonb_array_elements(att)) end),'training',training,'task_id',task_id,'created_at',created_at,'approved_at',approved_at)),'[]')
               from reddit_drafts where trashed_at is null and status = 'approved' and task_id is null and not coalesce(training,false)),
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'role',role,'status',status)),'[]') from profiles));
end $$;

-- save a day's plan in one go (replaces a plan that is not pushed yet)
create or replace function public.acc_save(p_day date, p_summary jsonb, p_items jsonb, p_by text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; st text;
begin
  if coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin') and not coalesce(is_staff(), false) then
    raise exception 'Only admins and managers can make plans'; end if;
  select id, status into pid, st from acc_plans where day = p_day for update;
  if st = 'pushed' then raise exception 'Today''s work was already pushed, so the plan cannot be replaced.'; end if;
  if pid is null then insert into acc_plans(day) values (p_day) returning id into pid; end if;
  delete from acc_items where plan_id = pid;
  insert into acc_items(plan_id, day, pos, part, at, brand_id, code, type, step, src, task_id, piece_id, draft_id, src_sort, seq, kind, sub, title, body, thread, post_title, links, att, parent_pos, account, notes, assignee)
  select pid, p_day, x.pos, x.part, x.at, x.brand_id, x.code, x.type, x.step, x.src, x.task_id, x.piece_id, x.draft_id, x.src_sort, x.seq, x.kind, x.sub, x.title, x.body, x.thread, x.post_title, coalesce(x.links,'[]'), coalesce(x.att,0), x.parent_pos, x.account, x.notes,
         coalesce((select t.assignee from tasks t where t.id = x.task_id), (select b.assignee from brands b where b.id = x.brand_id))
    from jsonb_to_recordset(coalesce(p_items,'[]')) as x(pos int, part int, at timestamptz, brand_id uuid, code text, type text, step int, src text, task_id uuid, piece_id uuid, draft_id uuid, src_sort int, seq int, kind text, sub text, title text, body text, thread text, post_title text, links jsonb, att int, parent_pos int, account text, notes text);
  update acc_plans set status = 'ready', n_items = (select count(*) from acc_items where plan_id = pid), built_at = now(), built_by = coalesce(p_by, (select name from profiles where id = auth.uid()), 'daily timer'),
    summary = p_summary, snooze_until = null where id = pid;
  return pid;
end $$;

-- "I've pushed today's work": approved drafts in the plan become brand tasks (like "Push to brand tasks"), every item is marked pushed
create or replace function public.acc_push(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare it record; d record; tid uuid; nt int := 0; c text; i int; pl record;
begin
  if not coalesce(is_staff(), false) then raise exception 'Only admins and managers can push the plan'; end if;
  select * into pl from acc_plans where id = p_plan for update;
  if pl.id is null then raise exception 'That plan is gone. Make today''s plan again.'; end if;
  if exists (select 1 from acc_items where plan_id = p_plan and draft_id is not null and task_id is null) and not (is_admin() or has_perm('reddit_push')) then
    raise exception 'You are not allowed to push drafts into brand tasks'; end if;
  for it in select distinct draft_id from acc_items where plan_id = p_plan and draft_id is not null and task_id is null loop
    select * into d from reddit_drafts where id = it.draft_id;
    if d.id is null then continue; end if;
    tid := d.task_id;
    if tid is null then
      insert into tasks(brand_id, label, sub, thread, kind) values (d.brand_id, '', regexp_replace(coalesce(d.sub,''), '^/?r/', '', 'i'), case when d.kind = 'post' then '' else coalesce(d.thread_url,'') end, case when d.kind = 'post' then 'post' else 'comment' end) returning id into tid;
      if d.kind = 'post' then
        insert into pieces(task_id, brand_id, kind, ptitle, body, sort, links, att) values (tid, d.brand_id, 'post', coalesce(d.title,''), coalesce(d.body,''), 0, coalesce(d.links,'[]'), coalesce(d.att,'[]'));
        i := 0;
        for c in select case when jsonb_typeof(e) = 'string' then e #>> '{}' else coalesce(e->>'body','') end from jsonb_array_elements(case when jsonb_typeof(d.comments) = 'array' and jsonb_array_length(d.comments) > 0 then d.comments when coalesce(trim(d.first_comment),'') <> '' then jsonb_build_array(d.first_comment) else '[]'::jsonb end) e loop
          if trim(c) <> '' then i := i + 1; insert into pieces(task_id, brand_id, kind, body, sort, links, att) values (tid, d.brand_id, 'comment', trim(c), i, coalesce(d.links,'[]'), '[]'); end if;
        end loop;
      else
        insert into pieces(task_id, brand_id, kind, body, sort, links, att) values (tid, d.brand_id, 'comment', coalesce(d.body,''), 0, coalesce(d.links,'[]'), coalesce(d.att,'[]'));
      end if;
      update reddit_drafts set status = 'pushed', task_id = tid, pushed_at = now(),
        history = coalesce(history,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', (extract(epoch from now())*1000)::bigint, 'by', coalesce((select name from profiles where id = auth.uid()),''), 'what', 'Pushed into the brand''s tasks by the Accountability partner'))
        where id = d.id;
      nt := nt + 1;
    end if;
    update acc_items x set task_id = tid, seq = (select seq from tasks where id = tid),
      piece_id = (select p.id from pieces p where p.task_id = tid and p.sort = coalesce(x.src_sort,0) and (x.type <> 'post' or p.kind = 'post') order by (p.kind = 'post') desc limit 1)
      where x.plan_id = p_plan and x.draft_id = d.id;
  end loop;
  update acc_items set status = 'pushed', updated_at = now() where plan_id = p_plan and status = 'planned';
  update acc_items x set assignee = coalesce(x.assignee, (select t.assignee from tasks t where t.id = x.task_id), (select b.assignee from brands b where b.id = x.brand_id)) where plan_id = p_plan;
  update acc_plans set status = 'pushed', pushed_at = now(), pushed_by = auth.uid(), snooze_until = null where id = p_plan;
  update rm_alerts set resolved_at = now(), resolved_by = 'pushed' where key = 'acc_push' and resolved_at is null;
  return jsonb_build_object('ok', true, 'new_tasks', nt, 'items', (select count(*) from acc_items where plan_id = p_plan));
end $$;

-- tick items off as links come in (also run by the hourly timer)
create or replace function public.acc_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update acc_items x set status = s.st, updated_at = now() from (
    select i.id, case when p.url is null then i.status when p.status = 'live' then 'live' when p.status = 'removed' then 'deleted' else 'published' end st
      from acc_items i join pieces p on p.id = i.piece_id where i.status <> 'moved' and i.day >= (now() at time zone 'Africa/Nairobi')::date - 7) s
   where x.id = s.id and x.status is distinct from s.st;
  get diagnostics n = row_count; return n;
end $$;

revoke all on function public.acc_data() from public, anon;
revoke all on function public.acc_save(date, jsonb, jsonb, text) from public, anon;
revoke all on function public.acc_push(uuid) from public, anon;
revoke all on function public.acc_tick() from public, anon;
grant execute on function public.acc_data() to authenticated, service_role;
grant execute on function public.acc_save(date, jsonb, jsonb, text) to authenticated, service_role;
grant execute on function public.acc_push(uuid) to authenticated;
grant execute on function public.acc_tick() to authenticated, service_role;

insert into public.acc_settings(k, v) values ('gap_min','17'),('gap_max','20'),('warm_min','10'),('warm_max','20'),('buffer','20'),('part','10'),('start','"09:00"'),('evening','"19:00"'),('cap_per_person','20'),('team_cap','0'),('owner','"Elvis"')
on conflict (k) do nothing;

-- the planner runs every hour: makes the day's plan from 07:00 Nairobi, ticks work off, nags until pushed, sums up at 19:00
select cron.unschedule('acc-plan') where exists (select 1 from cron.job where jobname = 'acc-plan');
select cron.schedule('acc-plan', '0 * * * *', $c$select net.http_post(url := 'https://fkrgiaeglingmogcsyik.supabase.co/functions/v1/acc-plan', body := '{"mode":"auto"}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 60000)$c$);

select 'accountability partner ready' as done;
