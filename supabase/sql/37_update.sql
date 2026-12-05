-- 37_update.sql  Accountability partner: the planner also counts drafts still waiting for approval, per brand.
-- Replaces the read function only; adds, removes nothing.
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
    'waiting', (select coalesce(jsonb_object_agg(brand_id, n),'{}') from (select brand_id, count(*) n from reddit_drafts where trashed_at is null and status in ('draft','review') and not coalesce(training,false) group by brand_id) w),
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'role',role,'status',status)),'[]') from profiles));
end $$;
select 'acc_data has waiting drafts' as done;
