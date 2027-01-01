-- 45: replies to one person. tasks.reply_to = the Reddit username whose comment the text answers (empty = a normal comment).
-- Safe to run twice: each function is changed only where the new field is not there yet.
alter table public.tasks add column if not exists reply_to text;
alter table public.acc_items add column if not exists reply_to text;
do $do$ begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_reply_to_name') then
    alter table public.tasks add constraint tasks_reply_to_name check (reply_to is null or reply_to ~ '^[A-Za-z0-9_-]{3,20}$'); end if;
end $do$;
do $do$
declare r record; d text; n text;
begin
  for r in select * from (values
    ('acc_data',     $a$'sub',sub,'thread',thread,'created_at'$a$,           $b$'sub',sub,'thread',thread,'reply_to',reply_to,'created_at'$b$),
    ('open_brand',   $a$'thread', t.thread, 'kind', t.kind$a$,               $b$'thread', t.thread, 'reply_to', t.reply_to, 'kind', t.kind$b$),
    ('client_brand', $a$'thread', t.thread, 'task_kind', t.kind$a$,          $b$'thread', t.thread, 'reply_to', t.reply_to, 'task_kind', t.kind$b$),
    ('tasks_guard',  $a$or new.thread is distinct from old.thread$a$,        $b$or new.thread is distinct from old.thread or new.reply_to is distinct from old.reply_to$b$),
    ('acc_save',     $a$parent_pos, account, notes, assignee)$a$,            $b$parent_pos, account, notes, reply_to, assignee)$b$),
    ('acc_save',     $a$x.parent_pos, x.account, x.notes,$a$,                $b$x.parent_pos, x.account, x.notes, nullif(x.reply_to,''),$b$),
    ('acc_save',     $a$account text, notes text)$a$,                        $b$account text, notes text, reply_to text)$b$)
  ) v(fn, old, new) loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = r.fn;
    if d is null then raise exception '% not found', r.fn; end if;
    if position(r.new in d) > 0 then continue; end if;
    n := replace(d, r.old, r.new);
    if n = d then raise exception '%: the line to change was not found', r.fn; end if;
    execute n;
  end loop;
end $do$;
notify pgrst, 'reload schema';
