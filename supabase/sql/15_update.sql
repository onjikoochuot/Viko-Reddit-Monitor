-- Update 15: lets a report that GitHub could not finish be completed by your own computer.
alter table report_jobs add column if not exists retry_local boolean not null default false;
create index if not exists report_jobs_retry_idx on report_jobs(retry_local) where retry_local;
