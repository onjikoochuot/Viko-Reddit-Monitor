# Server code (copy of what runs in Supabase project fkrgiaeglingmogcsyik)

- functions/reddit-api   – Reddit reading, link checks, typed-up copies for reports (deployed v25)
- functions/hyper-service – link checker + alert bell (v17, deploy with --no-verify-jwt). Its live/deleted rule is a copy of reports/rules.js (between the <truth> markers); the report tests check they are equal.
- functions/other-api    – Google search, AI file reader, Viko assistant chat (v6, --no-verify-jwt)
- functions/team-admin   – team management
- functions/acc-plan     – Accountability partner: hourly planner (07:00 plan, ticks, push reminder, 19:00 summary, "preview" mode). acc.js is an exact copy of accountability.js (--no-verify-jwt)
- sql/                   – the setup script and the numbered updates, in the order they were applied (history; the live database is the truth)

No secrets are stored here. Keys live in Supabase → Edge Functions → Secrets and in the locked app_secret table.
Deploying still needs `npx supabase login` once on the machine that deploys.
