-- Update 19: team levels (Super manager, Manager, Team member) and permissions
-- Admin stays the only one who can see money (earnings, pricing, rates, payments, invoices),
-- change settings, change anyone's permissions, or delete things for good.
-- Safe to run more than once.

-- 1. Levels, who reports to whom, and per-person permission overrides
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('admin','supermanager','manager','member'));
alter table profiles add column if not exists reports_to uuid references profiles(id) on delete set null;
alter table profiles add column if not exists perms jsonb not null default '{}'::jsonb;
alter table brands   add column if not exists created_by uuid references profiles(id) on delete set null default auth.uid();
alter table brands   alter column created_by set default auth.uid();

-- 2. What each level may do by default (admin edits this in Team > Levels)
create table if not exists role_perm_defaults (
  role text not null check (role in ('supermanager','manager')),
  perm text not null,
  primary key (role, perm)
);
alter table role_perm_defaults enable row level security;
drop policy if exists rpd_admin on role_perm_defaults;
create policy rpd_admin on role_perm_defaults for all to authenticated using (is_admin()) with check (is_admin());

insert into role_perm_defaults (role, perm)
select r, p from (values
  ('supermanager','brand_view_all'),('supermanager','brand_add'),('supermanager','brand_edit'),('supermanager','brand_assign'),
  ('supermanager','brand_archive'),('supermanager','brand_delete'),
  ('supermanager','work_add'),('supermanager','work_delete'),('supermanager','task_assign'),('supermanager','work_download'),('supermanager','links_submit'),
  ('supermanager','reddit_find'),('supermanager','reddit_draft'),('supermanager','reddit_approve'),('supermanager','reddit_push'),('supermanager','reports_make'),
  ('supermanager','client_view'),('supermanager','client_edit'),
  ('supermanager','team_view'),('supermanager','team_activity'),('supermanager','team_approve'),('supermanager','team_pause'),('supermanager','team_assign'),('supermanager','team_promote'),
  ('manager','brand_add'),('manager','brand_edit'),('manager','brand_assign'),
  ('manager','work_add'),('manager','task_assign'),('manager','work_download'),('manager','links_submit'),
  ('manager','reddit_find'),('manager','reddit_draft'),('manager','reddit_approve'),('manager','reddit_push'),('manager','reports_make'),
  ('manager','client_view'),
  ('manager','team_view'),('manager','team_activity')
) as v(r, p)
where not exists (select 1 from role_perm_defaults);

-- 3. Helpers (all read the signed-in person; nobody can ask about someone else's permissions)
-- Things only the admin can ever do. They cannot be handed to anyone.
create or replace function perm_locked(p text) returns boolean
language sql immutable as $$
  select p = any (array['money','settings','levels_edit','delete_forever','export_all'])
$$;

create or replace function my_role() returns text
language sql security definer set search_path = public stable as $$
  select role from profiles where id = auth.uid() and status = 'active'
$$;

create or replace function is_staff() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select role in ('admin','supermanager','manager') and status = 'active' from profiles where id = auth.uid()), false)
$$;

create or replace function has_perm(p text) returns boolean
language plpgsql security definer set search_path = public stable as $$
declare r text; s text; o jsonb;
begin
  select role, status, perms into r, s, o from profiles where id = auth.uid();
  if s is distinct from 'active' then return false; end if;
  if r = 'admin' then return true; end if;
  if r not in ('supermanager','manager') then return false; end if;
  if perm_locked(p) then return false; end if;
  if o ->> p is not null then return (o ->> p) = 'true'; end if;
  return exists (select 1 from role_perm_defaults d where d.role = r and d.perm = p);
end $$;

-- everything the signed-in person may do, as a list (admin gets '*')
create or replace function my_perms() returns json
language plpgsql security definer set search_path = public stable as $$
declare r text; s text; o jsonb; res text[];
begin
  select role, status, perms into r, s, o from profiles where id = auth.uid();
  if s is distinct from 'active' then return json_build_object('role', r, 'perms', '[]'::json); end if;
  if r = 'admin' then return json_build_object('role', r, 'perms', '["*"]'::json); end if;
  if r not in ('supermanager','manager') then return json_build_object('role', r, 'perms', '[]'::json); end if;
  select coalesce(array_agg(k), '{}') into res from (
    select d.perm as k from role_perm_defaults d
     where d.role = r and not perm_locked(d.perm) and (o ->> d.perm) is null
    union
    select e.key from jsonb_each_text(o) e where e.value = 'true' and not perm_locked(e.key)
  ) q;
  return json_build_object('role', r, 'perms', to_json(res));
end $$;

-- Is this person inside my reach? Admin: everyone. Super manager: managers and team members.
-- Manager: only the team members who report to them. Everyone: themselves.
create or replace function in_scope(t uuid) returns boolean
language plpgsql security definer set search_path = public stable as $$
declare r text; tr text; tp uuid;
begin
  select role into r from profiles where id = auth.uid() and status = 'active';
  if r is null then return false; end if;
  if t = auth.uid() then return true; end if;
  if r = 'admin' then return true; end if;
  select role, reports_to into tr, tp from profiles where id = t;
  if r = 'supermanager' then return coalesce(tr in ('manager','member'), false); end if;
  if r = 'manager' then return coalesce(tr = 'member' and tp = auth.uid(), false); end if;
  return false;
end $$;

-- Which brands a manager may see: all (if allowed), or the ones they created, or ones given to their team
create or replace function brand_ok(bid uuid) returns boolean
language plpgsql security definer set search_path = public stable as $$
begin
  if not is_staff() then return false; end if;
  if is_admin() or has_perm('brand_view_all') then return true; end if;
  return exists (
    select 1 from brands b where b.id = bid and (
      b.created_by = auth.uid()
      or (b.assignee is not null and in_scope(b.assignee))
      or exists (select 1 from tasks t where t.brand_id = b.id and t.assignee is not null and in_scope(t.assignee))));
end $$;

grant execute on function my_role(), is_staff(), has_perm(text), my_perms(), in_scope(uuid), brand_ok(uuid) to authenticated;

-- 4. A record of every change to levels and permissions (admin reads it)
create table if not exists staff_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor uuid,
  target uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb
);
alter table staff_log enable row level security;
drop policy if exists sl_admin on staff_log;
create policy sl_admin on staff_log for select to authenticated using (is_admin());

-- 5. People: who can see and change whom
drop policy if exists p_sel on profiles;
create policy p_sel on profiles for select to authenticated
  using (is_admin() or id = auth.uid() or (is_staff() and has_perm('team_view') and in_scope(id)));
drop policy if exists p_upd on profiles;
create policy p_upd on profiles for update to authenticated using (is_admin()) with check (is_admin());
drop policy if exists p_upd_staff on profiles;
create policy p_upd_staff on profiles for update to authenticated
  using (is_staff() and not is_admin() and id <> auth.uid() and in_scope(id)
         and (has_perm('team_approve') or has_perm('team_pause') or has_perm('team_assign') or has_perm('team_promote')))
  with check (is_staff() and not is_admin() and id <> auth.uid() and in_scope(id));

create or replace function profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare actor text; n int;
begin
  if auth.uid() is null or current_setting('app.skip_guard', true) = '1' then return new; end if;   -- SQL editor, the server, and tidy-ups
  actor := my_role();
  if new.id is distinct from old.id or new.email is distinct from old.email then
    raise exception 'That cannot be changed'; end if;
  if actor = 'admin' then
    if old.role = 'admin' and old.id = auth.uid() and (new.role <> 'admin' or new.status <> 'active') then
      raise exception 'You are the admin. Make someone else admin first, then change your own level.'; end if;
    if old.role = 'admin' and (new.role <> 'admin' or new.status <> 'active') then
      select count(*) into n from profiles where role = 'admin' and status = 'active' and id <> old.id;
      if n = 0 then raise exception 'There must always be one active admin'; end if;
    end if;
  elsif actor in ('supermanager','manager') then
    if new.perms is distinct from old.perms then raise exception 'Only the admin can change permissions'; end if;
    if new.name is distinct from old.name then raise exception 'That cannot be changed'; end if;
    if new.role is distinct from old.role then
      if not has_perm('team_promote') then raise exception 'You are not allowed to change levels'; end if;
      if old.role not in ('member','manager') or new.role not in ('member','manager') then
        raise exception 'Only the admin can make or change a Super manager or an admin'; end if;
      if actor = 'manager' then raise exception 'Only a Super manager or the admin can change levels'; end if;
    end if;
    if new.status is distinct from old.status then
      if old.status = 'pending' then
        if not has_perm('team_approve') then raise exception 'You are not allowed to approve people'; end if;
      elsif not has_perm('team_pause') then raise exception 'You are not allowed to pause or remove people'; end if;
    end if;
    if new.reports_to is distinct from old.reports_to then
      if not has_perm('team_assign') then raise exception 'You are not allowed to move people between managers'; end if;
      if new.reports_to is not null then
        if new.role = 'manager' then
          if not exists (select 1 from profiles where id = new.reports_to and role = 'supermanager') then
            raise exception 'A manager can only report to a Super manager'; end if;
        elsif not exists (select 1 from profiles where id = new.reports_to and role = 'manager' and status = 'active') then
          raise exception 'A team member can only report to a manager'; end if;
        if actor = 'manager' and new.reports_to <> auth.uid() then
          raise exception 'You can only bring people into your own team'; end if;
      end if;
    end if;
  else
    raise exception 'You are not allowed to do that';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_t on profiles;
create trigger profiles_guard_t before update on profiles for each row execute function profiles_guard();

-- tidy up when someone stops being a manager or leaves
create or replace function profiles_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role in ('manager','supermanager') and (new.role is distinct from old.role or new.status = 'blocked') then
    perform set_config('app.skip_guard', '1', true);
    update profiles set reports_to = null where reports_to = old.id;
    perform set_config('app.skip_guard', '0', true);
  end if;
  if new.role is distinct from old.role or new.status is distinct from old.status
     or new.perms is distinct from old.perms or new.reports_to is distinct from old.reports_to then
    insert into staff_log (actor, target, action, detail) values (auth.uid(), new.id, 'profile',
      jsonb_build_object('role', jsonb_build_array(old.role, new.role), 'status', jsonb_build_array(old.status, new.status),
                         'reports_to', jsonb_build_array(old.reports_to, new.reports_to),
                         'perms_changed', new.perms is distinct from old.perms));
  end if;
  return null;
end $$;
drop trigger if exists profiles_after_t on profiles;
create trigger profiles_after_t after update on profiles for each row execute function profiles_after();

-- a person who stops being a manager loses personal permission overrides (done before the update lands)
create or replace function profiles_clear_perms() returns trigger
language plpgsql as $$
begin
  if new.role not in ('manager','supermanager') then new.perms := '{}'::jsonb; end if;
  return new;
end $$;
drop trigger if exists profiles_clear_perms_t on profiles;
create trigger profiles_clear_perms_t before update on profiles for each row execute function profiles_clear_perms();

-- 6. Brands
drop policy if exists b_staff_sel on brands;
create policy b_staff_sel on brands for select to authenticated using ((created_by = auth.uid() and is_staff()) or brand_ok(id));
drop policy if exists b_staff_ins on brands;
create policy b_staff_ins on brands for insert to authenticated with check (is_staff() and has_perm('brand_add'));
drop policy if exists b_staff_upd on brands;
create policy b_staff_upd on brands for update to authenticated
  using (brand_ok(id) and (has_perm('brand_edit') or has_perm('brand_assign') or has_perm('brand_archive') or has_perm('brand_delete')))
  with check (brand_ok(id));

create or replace function brands_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or is_admin() then return new; end if;
  if not is_staff() then raise exception 'You are not allowed to do that'; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if new.assignee is not null and not in_scope(new.assignee) then raise exception 'You can only give work to your own team'; end if;
    if (new.status <> 'draft' or new.access <> 'admin' or new.assignee is not null) and not has_perm('brand_assign') then
      raise exception 'You are not allowed to assign or publish a brand'; end if;
    if new.client_id is not null and not has_perm('brand_edit') then raise exception 'You are not allowed to change the client'; end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.open_token is distinct from old.open_token
     or new.client_token is distinct from old.client_token or new.created_by is distinct from old.created_by then
    raise exception 'That cannot be changed'; end if;
  if (new.name is distinct from old.name or new.client_id is distinct from old.client_id or new.due_on is distinct from old.due_on)
     and not has_perm('brand_edit') then raise exception 'You are not allowed to edit this brand'; end if;
  if (new.status is distinct from old.status or new.access is distinct from old.access or new.assignee is distinct from old.assignee)
     and not has_perm('brand_assign') then raise exception 'You are not allowed to assign or publish a brand'; end if;
  if new.assignee is distinct from old.assignee and new.assignee is not null and not in_scope(new.assignee) then
    raise exception 'You can only give work to your own team'; end if;
  if new.archived_at is distinct from old.archived_at and not has_perm('brand_archive') then
    raise exception 'You are not allowed to archive a brand'; end if;
  if new.trashed_at is distinct from old.trashed_at and not has_perm('brand_delete') then
    raise exception 'You are not allowed to delete a brand'; end if;
  return new;
end $$;
drop trigger if exists brands_guard_t on brands;
create trigger brands_guard_t before insert or update on brands for each row execute function brands_guard();

-- 7. Tasks and pieces
drop policy if exists t_staff_sel on tasks;
create policy t_staff_sel on tasks for select to authenticated using (brand_ok(brand_id));
drop policy if exists t_staff_ins on tasks;
create policy t_staff_ins on tasks for insert to authenticated with check (brand_ok(brand_id) and has_perm('work_add'));
drop policy if exists t_staff_upd on tasks;
create policy t_staff_upd on tasks for update to authenticated
  using (brand_ok(brand_id) and (has_perm('work_add') or has_perm('task_assign') or has_perm('brand_archive') or has_perm('work_delete')))
  with check (brand_ok(brand_id));
drop policy if exists t_staff_del on tasks;
create policy t_staff_del on tasks for delete to authenticated using (brand_ok(brand_id) and has_perm('work_delete'));

create or replace function tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or is_admin() then return new; end if;
  if not is_staff() then return new; end if;               -- members only read; their changes come through submit_link
  if tg_op = 'INSERT' then
    if new.assignee is not null and not in_scope(new.assignee) then raise exception 'You can only give work to your own team'; end if;
    return new;
  end if;
  if new.assignee is distinct from old.assignee then
    if not has_perm('task_assign') then raise exception 'You are not allowed to assign tasks'; end if;
    if new.assignee is not null and not in_scope(new.assignee) then raise exception 'You can only give work to your own team'; end if;
  end if;
  if new.archived_at is distinct from old.archived_at or new.keep is distinct from old.keep then
    if not has_perm('brand_archive') then raise exception 'You are not allowed to archive tasks'; end if;
  end if;
  if new.trashed_at is distinct from old.trashed_at and not has_perm('work_delete') then
    raise exception 'You are not allowed to delete tasks'; end if;
  if (new.label is distinct from old.label or new.sub is distinct from old.sub or new.thread is distinct from old.thread
      or new.due_on is distinct from old.due_on) and not (has_perm('work_add') or has_perm('brand_edit')) then
    raise exception 'You are not allowed to edit tasks'; end if;
  return new;
end $$;
drop trigger if exists tasks_guard_t on tasks;
create trigger tasks_guard_t before insert or update on tasks for each row execute function tasks_guard();

drop policy if exists c_staff_sel on pieces;
create policy c_staff_sel on pieces for select to authenticated using (brand_ok(brand_id));
drop policy if exists c_staff_ins on pieces;
create policy c_staff_ins on pieces for insert to authenticated with check (brand_ok(brand_id) and has_perm('work_add'));
drop policy if exists c_staff_upd on pieces;
create policy c_staff_upd on pieces for update to authenticated
  using (brand_ok(brand_id) and (has_perm('work_add') or has_perm('links_submit')))
  with check (brand_ok(brand_id));
drop policy if exists c_staff_del on pieces;
create policy c_staff_del on pieces for delete to authenticated using (brand_ok(brand_id) and has_perm('work_delete'));

-- 8. Publishing a link: team members as before, staff when allowed and the brand is in reach
create or replace function submit_link(pid uuid, u text) returns void
language plpgsql security definer set search_path = public as $$
declare p pieces;
begin
  select * into p from pieces where id = pid;
  if not (is_admin() or member_task(p.task_id) or (has_perm('links_submit') and brand_ok(p.brand_id))) then
    raise exception 'You are not allowed to do that'; end if;
  if u !~* 'reddit\.com/r/' then raise exception 'That is not a Reddit link'; end if;
  update pieces
     set url = split_part(split_part(u,'?',1),'#',1), published_at = now(), submitted_by = auth.uid(),
         status = 'checking', stage = 0, next_check = now() + interval '1 minute'
   where id = pid and url is null;
end $$;

-- 9. Clients, suggestions, activity
drop policy if exists cl_staff_sel on clients;
create policy cl_staff_sel on clients for select to authenticated using (is_staff() and has_perm('client_view'));
drop policy if exists cl_staff_ins on clients;
create policy cl_staff_ins on clients for insert to authenticated with check (is_staff() and has_perm('client_edit'));
drop policy if exists cl_staff_upd on clients;
create policy cl_staff_upd on clients for update to authenticated using (is_staff() and has_perm('client_edit')) with check (is_staff() and has_perm('client_edit'));

drop policy if exists sg_staff on suggestions;
create policy sg_staff on suggestions for all to authenticated
  using (brand_ok(brand_id) and has_perm('brand_edit')) with check (brand_ok(brand_id) and has_perm('brand_edit'));

drop policy if exists s_staff on sessions;
create policy s_staff on sessions for select to authenticated using (is_staff() and has_perm('team_activity') and in_scope(profile_id));

-- 10. Reddit work and reports
drop policy if exists rj_staff on report_jobs;
create policy rj_staff on report_jobs for all to authenticated
  using (is_staff() and has_perm('reports_make')) with check (is_staff() and has_perm('reports_make'));
drop policy if exists fj_staff on find_jobs;
create policy fj_staff on find_jobs for all to authenticated
  using (is_staff() and has_perm('reddit_find') and (brand_id is null or brand_ok(brand_id)))
  with check (is_staff() and has_perm('reddit_find') and (brand_id is null or brand_ok(brand_id)));
drop policy if exists bp_staff on brand_profiles;
create policy bp_staff on brand_profiles for all to authenticated
  using (brand_ok(brand_id) and (has_perm('reddit_find') or has_perm('reddit_draft')))
  with check (brand_ok(brand_id) and (has_perm('reddit_find') or has_perm('reddit_draft')));
drop policy if exists rd_staff on reddit_drafts;
create policy rd_staff on reddit_drafts for all to authenticated
  using (brand_ok(brand_id) and has_perm('reddit_draft')) with check (brand_ok(brand_id) and has_perm('reddit_draft'));

-- drafts can carry links and small images for the task they become
alter table reddit_drafts add column if not exists links jsonb not null default '[]'::jsonb;
alter table reddit_drafts add column if not exists att jsonb not null default '[]'::jsonb;

-- approving and pushing are their own permissions
create or replace function reddit_drafts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status in ('approved','pushed') then raise exception 'Create the draft first, then approve it'; end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'approved' and not has_perm('reddit_approve') then raise exception 'You are not allowed to approve drafts'; end if;
    if new.status = 'pushed' and not has_perm('reddit_push') then raise exception 'You are not allowed to push drafts into brand tasks'; end if;
  end if;
  return new;
end $$;
drop trigger if exists reddit_drafts_guard_t on reddit_drafts;
create trigger reddit_drafts_guard_t before insert or update on reddit_drafts for each row execute function reddit_drafts_guard();

drop policy if exists reports_staff_read on storage.objects;
create policy reports_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'reports' and is_staff() and has_perm('reports_make'));
drop policy if exists reports_staff_delete on storage.objects;
create policy reports_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and is_staff() and has_perm('reports_make'));

-- Money, settings, rules, invoices, rates, payments, plans and hours stay admin only
-- (their policies already say is_admin(), and nothing above gives anyone else access).
