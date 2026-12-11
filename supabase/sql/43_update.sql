-- 43: the spend log. Every paid AnyAPI call (Reddit API, Google, the AI) is counted per day, function and API, with its dollars.
create table if not exists api_spend (day date not null default ((now() at time zone 'Africa/Nairobi')::date), fn text not null, sku text not null,
  calls int not null default 0, usd numeric(12,6) not null default 0, primary key (day, fn, sku));
alter table api_spend enable row level security;
drop policy if exists aps_read on api_spend;
create policy aps_read on api_spend for select using (is_admin());
create or replace function spend_add(p_fn text, p_sku text, p_usd numeric) returns void language sql security definer set search_path = public as $$
  insert into api_spend(day, fn, sku, calls, usd) values ((now() at time zone 'Africa/Nairobi')::date, left(p_fn, 40), left(p_sku, 80), 1, greatest(coalesce(p_usd, 0), 0))
  on conflict (day, fn, sku) do update set calls = api_spend.calls + 1, usd = api_spend.usd + excluded.usd
$$;
revoke all on function spend_add(text, text, numeric) from public, anon, authenticated;
