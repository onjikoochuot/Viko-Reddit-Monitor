-- These four run as their owner (postgres), so "current_user = postgres" was true for everybody and the check let any signed-in person in.
-- session_user is who really connected: postgres for the timers, authenticator for the website. Undo: swap the two words back.
do $do$
declare f record; d text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('acc_data', 'acc_save', 'rm_alert', 'rm_alert_ok') loop
    d := replace(pg_get_functiondef(f.oid), 'current_user not in (''postgres''', 'session_user not in (''postgres''');
    if d not like '%session_user not in (%' then raise exception 'Check % by hand: its access line looks different', f.proname; end if;
    execute d;
  end loop;
end $do$;