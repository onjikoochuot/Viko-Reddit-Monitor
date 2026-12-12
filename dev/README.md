# Local test tools (not part of the website)

- Install once: `cd dev && npm install`
- **Everything at once: `cd dev` then `npm test`** (quick part only: `npm run test:unit`). What each test guards: `dev/FEATURES.md`
- Database rule tests (a throwaway Postgres inside Node): `node --test dev/sql.test.mjs`
- Browser tests (uses the Microsoft Edge on this computer, a pretend Supabase, no real data): `npx playwright test`
- Server tests: `cd supabase/functions && ../../dev/node_modules/.bin/deno test other-api/lib_test.ts`
- Task reader tests (splitting, joining parts, checking the AI against the text, brands, duplicates, learning, sample files; the AI is faked): `node --test dev/importer.test.mjs`
- Import screen in a browser (paste, files, AI down, redraws): `cd dev && npx playwright test import.spec.js`
- Sample files for imports: `dev/import-samples` (see its README)
- Accountability partner engine tests (weekly maths, buffer, catch-up, spacing, accounts, brand mix, alerts, pop-up, planner rules): `node --test dev/acc.test.mjs`
- Report tests (pairing, Nairobi dates, live/deleted rule, retries, PDF): `cd reports && node --test`
- App icons from `icons/icon.svg`: `node dev/make-icons.js`

## When you change a script file
`index.html` loads `importer.js?v=1` (the task reader), `viko-agent.js?v=3`, `accountability.js?v=2` (Accountability partner engine), `acc-ui.js?v=2` (its screen), `pwa.js?v=1`, `ui.js?v=1` and `fixes.js?v=1`. The installed app keeps these
files for speed, so **raise the number after `?v=`** in `index.html` whenever you change one of them. When you change
`sw.js`, change `VER` at its top: users then see "New version ready".
