-- Update 17: PDFs for "Find posts"
-- Lets a post search make a PDF with a screenshot of each post. These PDFs show under the search in Find posts,
-- not in the Make reports list. Safe to run more than once.
alter table report_jobs add column if not exists find_id uuid;
alter table report_jobs drop constraint if exists report_jobs_source_check;
alter table report_jobs add constraint report_jobs_source_check check (source in ('brand','upload','posts'));
