import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const R = require('../report-reader.js')
const items = [
  { key: 'a1', pos: 1, label: 'VRE C10', type: 'comment', sub: 'PPC', thread: 'https://www.reddit.com/r/PPC/comments/1xcrq8z/some_thread/' },
  { key: 'a2', pos: 2, label: 'LS Post8', type: 'post', sub: 'languagehub', title: 'Immersion schools: how do you stop yourself ending up speaking English' },
  { key: 'a3', pos: 3, label: 'LS C4', type: 'comment', sub: 'Spanish', thread: 'https://www.reddit.com/r/Spanish/comments/abc111/x/' },
  { key: 'a4', pos: 4, label: 'AGE Post1', type: 'post', sub: 'SaaS', title: 'How we cut churn' },
  { key: 'a5', pos: 5, label: 'VRE C11', type: 'comment', sub: 'SEO', thread: 'https://www.reddit.com/r/SEO/comments/1xgqf5p/how_do_you_find/' },
  { key: 'a6', pos: 6, label: 'AGE C2', type: 'post_comment', sub: 'SaaS', parentPos: 4 },
  { key: 'a7', pos: 7, label: 'CC C1', type: 'comment', sub: 'smallbusiness' },
  { key: 'a8', pos: 8, label: 'AGE C3', type: 'post_comment', sub: 'SaaS', parentPos: 4 },
  { key: 'a9', pos: 9, label: 'LS C5', type: 'comment', sub: 'Spanish' },
  { key: 'a10', pos: 10, label: 'VRE C12', type: 'comment', sub: 'SEO' },
  { key: 'a11', pos: 11, label: 'VRE C13', type: 'comment', sub: 'SEO' },
  { key: 'a12', pos: 12, label: 'AGE C4', type: 'post_comment', sub: 'SaaS', parentPos: 4 },
]
const by = (r) => Object.fromEntries(r.rows.map((x) => [x.pos, x]))
test('chat report with a skipped heading, blocked items and links given later', () => {
  const t = "⏭️ Skipped (2)\n\n* Items 8 and 12 — skipped per your decision after item 4’s removal left no live target post.\n\nAll published items are permanent, so nothing further is needed on them. Items 7, 10 and 11 remain blocked by Reddit-side conditions rather than by the accounts’ configuration; no content was altered or resubmitted to work around them.\nView all outputs (1)\nSave as skill\n05:19\non that table abobe, give me linksto items 1 and 2\nHere are the two links I had left out of the table:\n\n* Item 1 — VRE C10 (comment in r/PPC, `isitrelevanttho`, id `19tzbeluql3r8`): https://www.reddit.com/r/PPC/comments/1xcrq8z/comment/19tzbeluql3r8/\n* Item 2 — LS Post8 (post in r/languagehub, `flyingcat77`, id `1yinyn8`): https://www.reddit.com/r/languagehub/comments/1yinyn8/immersion_schools_how_do_you_stop_yourself_ending/"
  const r = by(R.read(t, items))
  assert.equal(r[1].status, 'live'); assert.match(r[1].url, /19tzbeluql3r8/)
  assert.equal(r[2].status, 'live'); assert.match(r[2].url, /1yinyn8/)
  assert.equal(r[4].status, 'deleted')
  for (const n of [8, 12]) assert.equal(r[n].status, 'skipped')
  for (const n of [7, 10, 11]) assert.equal(r[n].status, 'issue')
  for (const n of [3, 5, 6, 9]) assert.equal(r[n], undefined, 'item ' + n + ' was not mentioned')
})
test('table rows, codes written loosely, a reason turns "not done" into an issue', () => {
  const t = "| # | Code | Status | Link |\n|---|---|---|---|\n| 3 | LS C4 | ✅ Live | https://www.reddit.com/r/Spanish/comments/abc111/x/def222/ |\n| 5 | VRE C11 | Removed by mods | |\nvre c12 not done today, karma too low\nLS-C5 posted -> https://reddit.com/r/Spanish/comments/zz9/y/qq1/"
  const r = by(R.read(t, items))
  assert.equal(r[3].status, 'live'); assert.match(r[3].url, /def222/)
  assert.equal(r[5].status, 'deleted'); assert.equal(r[9].status, 'live'); assert.equal(r[10].status, 'issue')
})
test('a link alone finds its item by the thread', () => {
  const r = by(R.read('done: https://www.reddit.com/r/SEO/comments/1xgqf5p/how_do_you_find/abc12de/', items))
  assert.equal(r[5].status, 'live')
})
test('negation: "not removed" is not a deletion', () => {
  const r = by(R.read('Item 3 is not removed, still live https://www.reddit.com/r/Spanish/comments/abc111/x/zzz999/', items))
  assert.equal(r[3].status, 'live')
})
test('AI answer parsing and merge', () => {
  const rules = R.read('Item 3 live https://www.reddit.com/r/Spanish/comments/abc111/x/def222/', items)
  const ai = R.aiParse('```json\n[{"pos":3,"status":"live"},{"pos":6,"status":"deleted","note":"post gone"}]\n```', items)
  const m = by(R.merge(rules, ai))
  assert.equal(m[6].status, 'deleted'); assert.equal(m[3].status, 'live')
})
test('number words and brand/subreddit names', () => {
  const its = items.map((x) => Object.assign({}, x, { brand: { VRE: 'Viko Reddit Experts', LS: 'Linguaschools', AGE: 'Agentisend', CC: 'Close Collins' }[x.label.split(' ')[0]] }))
  const r = by(R.read('Items three and five were removed.\nThe Close Collins comment failed: account too new', its))
  assert.equal(r[3].status, 'deleted'); assert.equal(r[5].status, 'deleted'); assert.equal(r[7].status, 'issue')
})
