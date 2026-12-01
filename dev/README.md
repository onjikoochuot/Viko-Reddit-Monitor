# Local test tools (not part of the website)

- Install once: `cd dev && npm install`
- Browser tests (uses the Microsoft Edge on this computer, a pretend Supabase, no real data): `npx playwright test`
- Server tests: `cd supabase/functions && ../../dev/node_modules/.bin/deno test other-api/lib_test.ts`
- Report tests (pairing, Nairobi dates, live/deleted rule, retries, PDF): `cd reports && node --test`
- App icons from `icons/icon.svg`: `node dev/make-icons.js`

## When you change a script file
`index.html` loads `viko-agent.js?v=2`, `pwa.js?v=1`, `ui.js?v=1` and `fixes.js?v=1`. The installed app keeps these
files for speed, so **raise the number after `?v=`** in `index.html` whenever you change one of them. When you change
`sw.js`, change `VER` at its top: users then see "New version ready".
