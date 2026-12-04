-- 35_update.sql  Import: notes for the writer.  (safe to run more than once; adds only, removes nothing)
-- A task imported with "Note: ..." / "Notes for the writer" keeps that note; it shows on the task card.
alter table public.tasks add column if not exists note text;
select 'tasks.note ready' as done;
