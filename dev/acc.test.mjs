// Tests for the Accountability partner engine (accountability.js). Run: node --test dev/acc.test.mjs
// No network, no real data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const A = require('../accountability.js')

const MIN = 6e4, DAY = 864e5
// Wednesday 2026-12-02 in Nairobi, 08:00 local = 05:00 UTC
const WED = '2026-12-02', NOW = Date.parse('2026-12-02T05:00:00Z')
const iso = (ms) => new Date(ms).toISOString()

test('the server planner uses the exact same engine file', () => {
  assert.equal(fs.readFileSync(new URL('../supabase/functions/acc-plan/acc.js', import.meta.url), 'utf8'), fs.readFileSync(new URL('../accountability.js', import.meta.url), 'utf8'))
})

test('weeks start on Monday in Nairobi time and skip Sunday by default', () => {
  const w = A.weekOf(WED, 1)
  assert.deepEqual(w, { start: '2026-11-30', end: '2026-12-07' })
  assert.deepEqual(A.workDays(w), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
  assert.deepEqual(A.workDays(w, [1, 2, 3, 4, 5, 6], '2026-12-03'), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'])
  // 23:30 UTC on Tuesday is already Wednesday in Nairobi
  assert.equal(A.dayOf(Date.parse('2026-12-01T23:30:00Z')), '2026-12-02')
})

test('weekly maths: buffer, even pace, behind means more today', () => {
  const wd = A.workDays(A.weekOf(WED, 1))
  // 10 comments, +20% buffer = 12 over 6 days = 2 a day. Wednesday: 2 days passed, so 4 expected.
  const onPace = A.quota({ target: 10, buffer: 20, live: 4, pending: 0, workDays: wd, today: WED })
  assert.equal(onPace.bt, 12); assert.equal(onPace.base, 2); assert.equal(onPace.left, 8); assert.equal(onPace.daysLeft, 4)
  assert.equal(onPace.today, 2); assert.equal(onPace.behind, 0); assert.equal(onPace.extra, 0)
  const behind = A.quota({ target: 10, buffer: 20, live: 0, pending: 0, workDays: wd, today: WED })
  assert.equal(behind.behind, 4); assert.equal(behind.today, 3); assert.equal(behind.extra, 1) // 12 left over 4 days
  // rounding up: 7 posts, no buffer, 6 days -> 2 today
  assert.equal(A.quota({ target: 7, buffer: 0, live: 0, workDays: wd, today: '2026-11-30' }).today, 2)
  // being confirmed is not done, but it is not planned again either
  const pend = A.quota({ target: 10, buffer: 20, live: 2, pending: 2, workDays: wd, today: WED })
  assert.equal(pend.done, 2); assert.equal(pend.left, 8)
  // Sunday is not a working day: nothing planned
  assert.equal(A.quota({ target: 10, buffer: 20, live: 0, workDays: wd, today: '2026-12-06' }).today, 0)
})

test('deleted work does not count, so its slot comes back', () => {
  const tasks = [{ id: 't1', brand_id: 'b', kind: 'comment', sub: 'x', thread: 'https://www.reddit.com/r/x/comments/abc/t/', created_at: iso(NOW - 9 * DAY) }]
  const pieces = [
    { id: 'p1', task_id: 't1', brand_id: 'b', kind: 'comment', url: 'https://reddit.com/1', status: 'live', published_at: '2026-11-30T08:00:00Z' },
    { id: 'p2', task_id: 't1', brand_id: 'b', kind: 'comment', url: 'https://reddit.com/2', status: 'removed', published_at: '2026-12-01T08:00:00Z' },
    { id: 'p3', task_id: 't1', brand_id: 'b', kind: 'comment', url: 'https://reddit.com/3', status: 'checking', published_at: '2026-12-01T09:00:00Z' },
    { id: 'p4', task_id: 't1', brand_id: 'b', kind: 'comment', url: 'https://reddit.com/4', status: 'live', published_at: '2026-11-20T09:00:00Z' }, // last week
  ]
  const tm = A.taskMap(tasks, pieces), c = A.weekCount(pieces, tm, 'b', A.weekOf(WED, 1))
  assert.deepEqual(c.comment, { live: 1, pending: 1, deleted: 1 })
  const wd = A.workDays(A.weekOf(WED, 1))
  const q1 = A.quota(Object.assign({ target: 5, buffer: 0, workDays: wd, today: WED }, c.comment))
  assert.equal(q1.left, 3) // 5 - 1 live - 1 pending; the deleted one is back in the plan
})

test('types: our post, comments under it, comments on threads, replies', () => {
  const tm = A.taskMap([{ id: 'a', kind: 'post' }, { id: 'b', kind: 'comment', thread: 'https://www.reddit.com/r/x/comments/abc/slug/' }, { id: 'c', kind: 'comment', thread: 'https://www.reddit.com/r/x/comments/abc/slug/kx9z2p1/' }], [{ task_id: 'a', kind: 'post' }])
  assert.equal(A.typeOf({ kind: 'post' }, tm.a), 'post')
  assert.equal(A.typeOf({ kind: 'comment' }, tm.a), 'post_comment')
  assert.equal(A.typeOf({ kind: 'comment' }, tm.b), 'comment')
  assert.equal(A.typeOf({ kind: 'comment' }, tm.c), 'reply')
})

/* a small world: 3 live brands, one paused, one in the Trash */
function world(o = {}) {
  const brands = [
    { id: 'bA', name: 'AMPM Exterminators (ampm.com)', status: 'live' },
    { id: 'bL', name: 'Linguaschools', status: 'live' },
    { id: 'bD', name: 'Dripify', status: 'live' },
    { id: 'bP', name: 'Paused Co', status: 'live', paused_at: iso(NOW) },
    { id: 'bT', name: 'Trash Co', status: 'live', trashed_at: iso(NOW) },
  ]
  const tasks = [], pieces = []
  let n = 0
  const addPost = (b, sub, coms, ageDays, due) => { const id = 't' + ++n; tasks.push({ id, brand_id: b, kind: 'post', seq: n, sub, created_at: iso(NOW - ageDays * DAY), due_on: due || null }); pieces.push({ id: id + 'p', task_id: id, brand_id: b, kind: 'post', ptitle: 'Title ' + id, body: 'Body ' + id, sort: 0, status: 'todo' }); for (let i = 1; i <= coms; i++) pieces.push({ id: id + 'c' + i, task_id: id, brand_id: b, kind: 'comment', body: 'Comment ' + i + ' of ' + id, sort: i, status: 'todo' }) }
  const addCom = (b, sub, ageDays, reply) => { const id = 't' + ++n; tasks.push({ id, brand_id: b, kind: 'comment', seq: n, sub, thread: 'https://www.reddit.com/r/' + sub + '/comments/x' + n + '/slug/' + (reply ? 'c' + n + '/' : ''), created_at: iso(NOW - ageDays * DAY) }); pieces.push({ id: id + 'p', task_id: id, brand_id: b, kind: 'comment', body: 'Text ' + id, sort: 0, status: 'todo' }) }
  ;['bA', 'bL', 'bD', 'bP', 'bT'].forEach((b) => { for (let i = 0; i < (o.posts ?? 3); i++) addPost(b, b + 'sub' + (i % 2), o.coms ?? 2, 10 - i); for (let i = 0; i < (o.comments ?? 8); i++) addCom(b, b + 'csub' + (i % 3), 20 - i) })
  const T = { posts: 6, cpp_min: 1, cpp_max: 2, comments: 12, replies: 0, days: [1, 2, 3, 4, 5, 6], buffer: 20 }
  const targets = { bA: Object.assign({}, T), bL: Object.assign({}, T), bD: Object.assign({}, T), bP: Object.assign({}, T), bT: Object.assign({}, T) }
  const profiles = [{ id: 'm1', name: 'Worker One', role: 'member', status: 'active' }, { id: 'm2', name: 'Worker Two', role: 'member', status: 'active' }]
  return { brands, tasks, pieces, targets, profiles, drafts: o.drafts || [], set: Object.assign({ team_cap: 200 }, o.set || {}), now: NOW, today: WED }
}

test('paused brands and brands in the Trash are never planned', () => {
  const r = A.build(world())
  const ids = new Set(r.items.map((x) => x.brand_id))
  assert.ok(ids.has('bA') && ids.has('bL') && ids.has('bD'))
  assert.ok(!ids.has('bP') && !ids.has('bT'))
  assert.ok(!r.brands.some((b) => b.brand.id === 'bP' || b.brand.id === 'bT'))
})

test('spacing: every publication is at least 10 minutes apart, 17-20 by default', () => {
  const r = A.build(world())
  const ts = r.items.map((x) => x.at)
  for (let i = 1; i < ts.length; i++) { const g = (ts[i] - ts[i - 1]) / MIN; assert.ok(g >= 17 && g <= 20, 'gap ' + g) }
  assert.deepEqual(A.check(r.items, r.set), [])
  // a setting below 10 is raised to 10
  const r2 = A.build(world({ set: { gap_min: 3, gap_max: 4 } }))
  for (let i = 1; i < r2.items.length; i++) assert.ok(r2.items[i].at - r2.items[i - 1].at >= 10 * MIN)
  // the morning plan starts at 09:00 Nairobi
  assert.equal(A.hhmm(r.items[0].at), '09:00')
})

test('a post with comments is a sequence: comments after a warm-up, each on a different account', () => {
  const r = A.build(world())
  const posts = r.items.filter((x) => x.type === 'post')
  assert.ok(posts.length > 0)
  posts.forEach((p) => {
    const kids = r.items.filter((x) => x.parent_pos === p.pos)
    assert.ok(kids.length >= 1 && kids.length <= 2)
    kids.forEach((k, i) => {
      assert.ok(k.pos > p.pos)
      assert.ok(k.at - p.at >= 10 * MIN, 'warm-up')
      assert.match(k.account, new RegExp('different account from item ' + p.pos))
      if (i > 0) assert.match(k.account, new RegExp('item ' + kids[0].pos))
      assert.equal(k.brand_id, p.brand_id)
    })
  })
  const txt = A.planText(r.items, r.set)
  assert.match(txt, /STEP 1: NEW POST in r\//)
  assert.match(txt, /When the post is live, copy its link and save it here\./)
  assert.match(txt, /STEP 2: COMMENT on the post from item \d+\n\nGo to the post you made in item \d+ \(r\/\w+\)\.\nUse a different account from the one that made the post and from the one that commented in item \d+\./)
  assert.match(txt, /COMMENT on existing thread\n\nGo to this post:\nLink to post: https:\/\/www\.reddit\.com\/r\/\w+\/comments\/[^\n]+\n\nThen leave this comment:\n/)
  assert.match(txt, /^PART 1 — items 1-10\. 17-20 min gap between each publication\./)
})

test('the brand mix: the same brand never twice in a row when it can be avoided', () => {
  const r = A.build(world())
  let same = 0
  for (let i = 1; i < r.items.length; i++) if (r.items[i].brand_id === r.items[i - 1].brand_id) same++
  assert.equal(same, 0)
  // only one brand: it has to repeat, and that is fine
  const w = world(); w.brands = w.brands.slice(0, 1)
  const r1 = A.build(w)
  assert.ok(r1.items.length > 3)
})

test('parts of about 10 items, and item numbers follow a drag', () => {
  const r = A.build(world())
  assert.ok(r.items.length > 10)
  assert.equal(r.items[10].part, 2)
  const items = r.items.map((x) => Object.assign({}, x))
  const post = items.find((x) => x.type === 'post'), kid = items.find((x) => x.parent_pos === post.pos)
  // drag the post to the very top: its comment now points to item 1
  items.splice(items.indexOf(post), 1); items.unshift(post)
  A.renumber(items, r.set, items[0].at)
  assert.equal(post.pos, 1); assert.equal(kid.parent_pos, 1)
  assert.match(kid.account, /different account from item 1/)
})

test('not enough drafts: a loud alert with exactly what is missing', () => {
  const r = A.build(world({ posts: 0, comments: 1 }))
  const s = r.short.find((x) => x.brand_id === 'bD')
  assert.ok(s.today.post >= 1 && s.today.comment >= 1)
  const al = A.alerts(r, {}).find((a) => a.key === 'acc_short_bD')
  assert.ok(al)
  assert.match(al.detail, /^Elvis, Dripify needs \d+ more new posts for today, .*\d+ more comments on existing threads for today/)
  assert.match(al.detail, / and in total \d+ new posts.* for the rest of this week/)
  assert.match(al.detail, /Find posts → Write a batch/)
})

test('order: tasks with a due date first, then the oldest; approved drafts are used too', () => {
  const w = world({ posts: 0, comments: 0 })
  w.tasks.push({ id: 'old', brand_id: 'bD', kind: 'comment', sub: 's', thread: 'https://www.reddit.com/r/s/comments/o1/x/', created_at: iso(NOW - 30 * DAY) })
  w.pieces.push({ id: 'oldp', task_id: 'old', brand_id: 'bD', kind: 'comment', body: 'old one', status: 'todo' })
  w.tasks.push({ id: 'due', brand_id: 'bD', kind: 'comment', sub: 's2', thread: 'https://www.reddit.com/r/s2/comments/o2/x/', created_at: iso(NOW - 1 * DAY), due_on: WED })
  w.pieces.push({ id: 'duep', task_id: 'due', brand_id: 'bD', kind: 'comment', body: 'due one', status: 'todo' })
  w.drafts = [{ id: 'd1', brand_id: 'bD', kind: 'post', status: 'approved', sub: 'r/newsub', title: 'Draft post', body: 'Draft body', comments: ['first', 'second', 'third'], created_at: iso(NOW - DAY) },
    { id: 'd2', brand_id: 'bD', kind: 'comment', status: 'draft', thread_url: 'https://www.reddit.com/r/a/comments/zz/q/', body: 'not approved yet' }]
  const us = A.order(A.units({ brandId: 'bD', tasks: w.tasks, pieces: w.pieces, drafts: w.drafts }))
  assert.equal(us[0].task_id, 'due'); assert.equal(us[1].task_id, 'old')
  assert.ok(us.some((u) => u.draft_id === 'd1' && u.type === 'post' && u.coms.length === 3))
  assert.ok(!us.some((u) => u.draft_id === 'd2'))
  const r = A.build(w)
  const dp = r.items.find((x) => x.draft_id === 'd1')
  assert.ok(dp); assert.equal(r.items.filter((x) => x.draft_id === 'd1' && x.type === 'post_comment').length, 2) // capped at 2 per post
  assert.match(A.head(dp), /Post \(new\) — STEP 1: NEW POST in r\/newsub/)
})

test('the team: never plan more than it can publish, and say when there is room for more brands', () => {
  const w = world({ set: { team_cap: 12 } })
  const r = A.build(w)
  assert.ok(r.items.length <= 12)
  assert.ok(r.trimmed > 0)
  assert.ok(A.alerts(r, {}).some((a) => a.key === 'acc_capacity_over'))
  const small = world({ posts: 0, comments: 1, set: { team_cap: 100 } })
  assert.ok(A.alerts(A.build(small), {}).some((a) => a.key === 'acc_capacity_free'))
  // learned output: people who published on several days
  const ps = []; for (let d = 1; d <= 5; d++) for (let i = 0; i < 6; i++) ps.push({ url: 'u', published_at: iso(NOW - d * DAY), submitted_by: 'm1' })
  const cap = A.capacity(ps, w.profiles, NOW, { cap_per_person: 20 })
  assert.equal(cap.rows.find((x) => x.id === 'm1').avg, 6)
  assert.equal(cap.total, 26) // 6 learned + 20 default for the person with no history yet
})

test('learning: high removals raise the buffer and push that subreddit back', () => {
  const tasks = [{ id: 'a', brand_id: 'b', kind: 'comment', sub: 'bad' }, { id: 'g', brand_id: 'b', kind: 'comment', sub: 'good' }]
  const pieces = []
  for (let i = 0; i < 6; i++) pieces.push({ task_id: 'a', brand_id: 'b', kind: 'comment', url: 'u', status: i < 4 ? 'removed' : 'live', published_at: iso(NOW - (i + 1) * DAY), hist: [{ t: NOW - (i + 1) * DAY + 5 * 36e5, s: 'removed' }] })
  for (let i = 0; i < 6; i++) pieces.push({ task_id: 'g', brand_id: 'b', kind: 'comment', url: 'u', status: 'live', published_at: iso(NOW - (i + 1) * DAY) })
  const L = A.learn(pieces, A.taskMap(tasks, pieces), NOW, 60)
  assert.equal(L.sub['b|bad'].avoid, true); assert.equal(L.sub['b|good'].avoid, false)
  assert.equal(L.sub['b|bad'].survH, 5)
  assert.equal(L.brand.b.n, 12)
  assert.ok(A.bufferFor({}, {}, L.brand.b) > 20) // 33% removed -> buffer above 20%
  assert.equal(A.bufferFor({}, {}, { rate: 0.1, n: 20 }), 20)
  const us = A.order([{ sub: 'bad', at: 1, src: 'task' }, { sub: 'good', at: 2, src: 'task' }], { avoid: new Set(['bad']) })
  assert.equal(us[0].sub, 'good')
})

test('the big reminder stays until pushed; a snooze lasts at most 1 hour', () => {
  const plan = { status: 'ready', n_items: 18 }
  assert.equal(A.needsPopup(plan, NOW), true)
  const sn = A.snoozeUntil(NOW, 600)
  assert.equal(Date.parse(sn) - NOW, 60 * MIN)
  assert.equal(A.needsPopup(Object.assign({}, plan, { snooze_until: sn }), NOW + 30 * MIN), false)
  assert.equal(A.needsPopup(Object.assign({}, plan, { snooze_until: sn }), NOW + 61 * MIN), true) // comes back
  assert.equal(A.needsPopup(Object.assign({}, plan, { status: 'pushed' }), NOW), false)
  assert.equal(A.needsPopup({ status: 'ready', n_items: 0 }, NOW), false)
})

test('status lights: green on pace, yellow a bit behind, red far behind', () => {
  const wd = A.workDays(A.weekOf(WED, 1))
  const q = (live) => ({ post: A.quota({ target: 0, workDays: wd, today: WED }), post_comment: A.quota({ target: 0, workDays: wd, today: WED }), reply: A.quota({ target: 0, workDays: wd, today: WED }), comment: A.quota({ target: 15, buffer: 20, live, workDays: wd, today: WED }) })
  assert.equal(A.statusOf(q(6), 'Dripify').status, 'green')
  assert.equal(A.statusOf(q(4), 'Dripify').status, 'yellow')
  assert.equal(A.statusOf(q(0), 'Dripify').status, 'red')
  assert.match(A.statusOf(q(6), 'Dripify').reason, /^Dripify: 6 of 15 comments on existing threads done, 4 days left, needs 3\/day$/)
})

test('evening: open items move to tomorrow, live ones are counted', () => {
  const items = [{ id: 'i1', piece_id: 'p1' }, { id: 'i2', piece_id: 'p2' }, { id: 'i3', piece_id: 'p3', status: 'pushed' }]
  const P = { p1: { url: 'u', status: 'live' }, p2: { url: 'u', status: 'removed' }, p3: { status: 'todo' } }
  const e = A.evening(items, P, [])
  assert.equal(e.live, 1); assert.equal(e.deleted, 1); assert.equal(e.open, 1); assert.deepEqual(e.openIds, ['i3'])
})

test('brand codes are short and unique', () => {
  const s = new Set()
  assert.equal(A.brandCode('AMPM Exterminators (ampmexterminators.com)', s), 'AMPM')
  assert.equal(A.brandCode('Close Collins', s), 'CC')
  assert.equal(A.brandCode('cryptic-air', s), 'CA')
  assert.equal(A.brandCode('Linguaschools', s), 'LIN')
  assert.equal(A.brandCode('Close Call', s), 'CC2')
})

test('"Tell the planner": plain requests become rules the plan follows', () => {
  const B = [{ id: 'bA', name: 'AMPM Exterminators (ampm.com)' }, { id: 'bL', name: 'Linguaschools' }, { id: 'bD', name: 'Dripify' }]
  const P = (t) => A.parseRule(t, B, WED)
  assert.deepEqual([P('skip Dripify today').kind, P('skip Dripify today').brand_id, P('skip Dripify today').until], ['skip', 'bD', WED])
  assert.equal(P('Linguaschools first please').kind, 'first')
  assert.equal(P('max 12 items a day').n, 12)
  assert.equal(P('start at 2pm').time, '14:00')
  assert.deepEqual([P('gap 15-18 minutes').min, P('gap 15-18 minutes').max], [15, 18])
  assert.equal(P('gap 3 minutes').min, 10) // never under 10
  assert.equal(P('avoid r/Marketing for Dripify').sub, 'marketing')
  assert.equal(P('skip AMPM until friday').until, '2026-12-04')
  const n = P('Use only aged accounts for AMPM')
  assert.equal(n.kind, 'note'); assert.equal(n.brand_id, 'bA')
  // applied to a real plan
  const w = world(); w.set.rules = [P('skip Dripify today'), P('Linguaschools first'), P('max 10 items a day'), P('start at 10:00'), P('Use only aged accounts'), Object.assign(P('skip AMPM'), { until: '2026-12-01' })]
  const r = A.build(w)
  assert.ok(!r.items.some((x) => x.brand_id === 'bD'))
  assert.ok(r.items.some((x) => x.brand_id === 'bA')) // the old rule ended yesterday
  assert.equal(r.items[0].brand_id, 'bL')
  assert.ok(r.items.length <= 10)
  assert.equal(A.hhmm(r.items[0].at), '10:00')
  assert.deepEqual(r.notes, ['Use only aged accounts'])
  assert.match(A.planText(r.items, Object.assign({}, r.set, { notes: r.notes })), /^NOTES FROM ELVIS:\n- Use only aged accounts/)
  assert.equal(A.ruleText(P('skip Dripify today')), 'Skip Dripify (today only)')
})

test('every type of task is checked for what is missing before publishing', () => {
  assert.deepEqual(A.problems({ type: 'post', sub: '', title: '', body: '' }), ['no subreddit', 'no post title', 'no post text'])
  assert.deepEqual(A.problems({ type: 'post', sub: 'x', title: 'T', body: 'B' }), [])
  assert.deepEqual(A.problems({ type: 'comment', body: 'hi', thread: '' }), ['no Reddit link to comment under'])
  assert.deepEqual(A.problems({ type: 'reply', body: 'hi', thread: 'https://www.reddit.com/r/x/comments/a/b/c/' }), [])
  assert.deepEqual(A.problems({ type: 'post_comment', body: '', parent_pos: 1 }), ['no comment text'])
  // never planned empty: a comment without a link, a comment without text, comments of a post that is waiting (sent back)
  const w = world({ posts: 0, comments: 0 })
  w.tasks.push({ id: 'nolink', brand_id: 'bD', kind: 'comment', sub: 's', thread: '', created_at: iso(NOW - DAY) })
  w.pieces.push({ id: 'nl', task_id: 'nolink', brand_id: 'bD', kind: 'comment', body: 'text', status: 'todo' })
  w.tasks.push({ id: 'notext', brand_id: 'bD', kind: 'comment', sub: 's', thread: 'https://www.reddit.com/r/s/comments/a/b/', created_at: iso(NOW - DAY) })
  w.pieces.push({ id: 'nt', task_id: 'notext', brand_id: 'bD', kind: 'comment', body: '  ', status: 'todo' })
  w.tasks.push({ id: 'waitpost', brand_id: 'bD', kind: 'post', sub: 's', thread: '', created_at: iso(NOW - DAY) })
  w.pieces.push({ id: 'wc', task_id: 'waitpost', brand_id: 'bD', kind: 'comment', body: 'under the post', status: 'todo' })
  const its = A.build(w).items
  assert.equal(its.filter((x) => ['nolink', 'notext', 'waitpost'].includes(x.task_id)).length, 0)
})

test('today\'s progress follows the link checker, and late or deleted work is flagged to act on now', () => {
  const at0 = NOW - 3 * 36e5
  const items = [{ pos: 1, code: 'A', brand_id: 'b', piece_id: 'p1', at: at0 }, { pos: 2, code: 'A', brand_id: 'b', piece_id: 'p2', at: at0 + 20 * MIN }, { pos: 3, code: 'A', brand_id: 'b', piece_id: 'p3', at: at0 + 40 * MIN, status: 'pushed' }, { pos: 4, code: 'A', brand_id: 'b', piece_id: 'p4', at: NOW + 36e5, status: 'pushed', type: 'comment', body: 'x', thread: 'https://www.reddit.com/r/a/comments/b/c/' }]
  const P = { p1: { url: 'u', status: 'live' }, p2: { url: 'u', status: 'removed' }, p3: { status: 'todo' }, p4: { status: 'todo' } }
  const g = A.progress(items, P, NOW, {})
  assert.deepEqual([g.live, g.deleted, g.open, g.late.length, g.pct], [1, 1, 2, 1, 25])
  const act = A.actNow({ plan: { status: 'pushed' }, items, prog: g, res: { items: [], brands: [], short: [] }, now: NOW, set: {} })
  assert.ok(act.some((a) => /1 item is late/.test(a.text) && /#3/.test(a.text)))
  assert.ok(act.some((a) => /deleted today: #2/.test(a.text)))
  assert.ok(A.actNow({ plan: { status: 'ready' }, items, prog: g, res: null, now: NOW, set: {} }).some((a) => /^Push today's work/.test(a.text)))
})

test('week by week runs Monday to Sunday; the past 7 days is rolling', () => {
  const tasks = [{ id: 't', brand_id: 'b', kind: 'comment', thread: 'https://www.reddit.com/r/x/comments/a/b/' }]
  const pub = (d, st) => ({ task_id: 't', brand_id: 'b', kind: 'comment', url: 'u', status: st || 'live', published_at: d })
  const pieces = [pub('2026-11-30T06:00:00Z'), pub('2026-12-02T04:00:00Z'), pub('2026-11-29T20:00:00Z'), pub('2026-11-29T22:00:00Z', 'removed'), pub('2026-11-23T08:00:00Z')]
  // 2026-11-29 20:00 UTC = Sunday 23:00 Nairobi (last week); 22:00 UTC = Monday 01:00 Nairobi (this week)
  const tm = A.taskMap(tasks, pieces), W = A.weeksBack(pieces, tm, 'b', { comments: 2, days: [1, 2, 3, 4, 5, 6] }, WED, 3)
  assert.deepEqual(W.map((w) => [w.start, w.end]), [['2026-11-30', '2026-12-06'], ['2026-11-23', '2026-11-29'], ['2026-11-16', '2026-11-22']])
  assert.deepEqual([W[0].live, W[0].deleted, W[0].met], [2, 1, true])
  assert.deepEqual([W[1].live, W[1].met], [2, true])
  assert.deepEqual([W[2].live, W[2].met], [0, false])
  const p7 = A.past7(pieces, tm, 'b', NOW) // since 2026-11-25 05:00 UTC
  assert.deepEqual([p7.total.live, p7.total.deleted], [3, 1])
})

test('drafts waiting for approval are mentioned when work is short', () => {
  const w = world({ posts: 0, comments: 0 }); w.waiting = { bD: 4 }
  const al = A.alerts(A.build(w), {}).find((a) => a.key === 'acc_short_bD')
  assert.match(al.detail, /4 drafts are waiting for approval in Reddit work\./)
})

test('weekly report: target vs live per brand with every link, Monday to Sunday', () => {
  const brands = [{ id: 'b', name: 'Dripify' }, { id: 'c', name: 'Other' }]
  const tasks = [{ id: 't', brand_id: 'b', kind: 'comment', seq: 4, sub: 'sales', thread: 'https://www.reddit.com/r/sales/comments/a/b/' }, { id: 'p', brand_id: 'b', kind: 'post', seq: 2, sub: 'saas' }]
  const pc = (task, kind, d, st, url) => ({ task_id: task, brand_id: 'b', kind, url, status: st, published_at: d, ptitle: kind === 'post' ? 'My post' : '' })
  const pieces = [pc('t', 'comment', '2026-11-30T06:00:00Z', 'live', 'https://reddit.com/c1'), pc('t', 'comment', '2026-12-01T06:00:00Z', 'removed', 'https://reddit.com/c2'), pc('p', 'post', '2026-12-02T06:00:00Z', 'live', 'https://reddit.com/p1'), pc('t', 'comment', '2026-12-07T06:00:00Z', 'live', 'https://reddit.com/next-week')]
  const r = A.weekReport({ weekStart: '2026-11-30', brands, targets: { b: { posts: 1, comments: 2, cpp_min: 0 } }, tasks, pieces })
  assert.deepEqual(r.week, { start: '2026-11-30', end: '2026-12-06' })
  assert.equal(r.brands.length, 1) // a brand with no target and no work is left out
  const b = r.brands[0]
  assert.deepEqual([b.target, b.live, b.deleted, b.met], [3, 2, 1, false])
  assert.deepEqual(b.items.map((x) => x.url), ['https://reddit.com/c1', 'https://reddit.com/p1']) // deleted left out unless asked
  assert.equal(A.weekReport({ weekStart: '2026-11-30', brands, targets: { b: { posts: 1, comments: 2 } }, tasks, pieces, withDeleted: true }).brands[0].items.length, 3)
  const txt = A.reportText(r)
  assert.match(txt, /^WEEKLY REPORT — 2026-11-30 to 2026-12-06 \(Monday to Sunday\)/)
  assert.match(txt, /== Dripify — target not met \(2 live of 3\)/)
  assert.match(txt, /new post · r\/saas · LIVE · My post\n {6}https:\/\/reddit\.com\/p1/)
  // met when every type reaches its target
  const met = A.weekReport({ weekStart: '2026-11-30', brands, targets: { b: { posts: 1, comments: 1 } }, tasks, pieces })
  assert.equal(met.brands[0].met, true)
})

test('targets per month or a campaign total: spread over the working days left, weekly share in reports', () => {
  // December 2026 has 27 working days Mon-Sat (Sundays 6, 13, 20, 27); November has 25
  const m = A.periodOf({ period: 'month' }, WED)
  assert.deepEqual([m.kind, m.start, m.end, m.label], ['month', '2026-12-01', '2027-01-01', 'in December'])
  const tasks = [{ id: 't', brand_id: 'b', kind: 'comment', thread: 'https://www.reddit.com/r/x/comments/a/b/' }]
  const pieces = [{ id: 'p', task_id: 't', brand_id: 'b', kind: 'comment', url: 'u', status: 'live', published_at: '2026-12-01T06:00:00Z' }, { id: 'q', task_id: 't', brand_id: 'b', kind: 'comment', url: 'u', status: 'live', published_at: '2026-11-28T06:00:00Z' }]
  const tm = A.taskMap(tasks, pieces), brand = { id: 'b', name: 'Dripify' }
  const w = A.brandWeek({ brand, target: { period: 'month', comments: 52, buffer: 0 }, pieces, tm, today: WED, set: {} })
  assert.equal(w.workDays.length, 27); assert.equal(w.q.comment.live, 1) // November work does not count in December
  assert.equal(w.q.comment.daysLeft, 26); assert.equal(w.q.comment.today, 2) // 51 left / 26 days, rounded up
  assert.match(w.reason, /^Dripify: 1 of 52 comments on existing threads done in December, 26 days left/)
  // a campaign: 30 comments between 1 and 12 December
  const c = A.brandWeek({ brand, target: { period: 'total', comments: 30, buffer: 0, start_on: '2026-12-01', end_on: '2026-12-12' }, pieces, tm, today: WED, set: {} })
  assert.deepEqual([c.week.start, c.week.end, c.workDays.length, c.q.comment.live, c.q.comment.daysLeft, c.q.comment.today], ['2026-12-01', '2026-12-13', 11, 1, 10, 3])
  assert.equal(A.brandWeek({ brand, target: { period: 'total', comments: 30, start_on: '2026-12-01', end_on: '2026-12-12' }, pieces, tm, today: '2026-12-14', set: {} }).ended, true)
  // the weekly share of Mon 30 Nov - Sun 6 Dec: 1/25 of November's 52 + 5/27 of December's 52 = 2.08 + 9.63 -> 12
  assert.equal(A.targetShare({ period: 'month', comments: 52 }, '2026-11-30', '2026-12-07').comment, 12)
  assert.equal(A.targetShare({ period: 'week', comments: 7 }, '2026-11-30', '2026-12-07').comment, 7)
  assert.equal(A.targetShare({ period: 'total', comments: 30, start_on: '2026-12-01', end_on: '2026-12-12' }, '2026-11-30', '2026-12-07').comment, 14) // 5 of 11 days
  const rep = A.weekReport({ weekStart: '2026-11-30', brands: [brand], targets: { b: { period: 'month', comments: 52 } }, tasks, pieces })
  assert.equal(rep.brands[0].target, 12)
})

test('arrange a plan: grouped by brand, posts first, comments first, by subreddit, mixed; comments stay after their post', () => {
  const r = A.build(world())
  const chk = (items) => { items.forEach((it) => { if (it.parent_pos) { const p = items.find((x) => x.pos === it.parent_pos); assert.ok(p && p.pos < it.pos && p.type === 'post') } }); assert.deepEqual(A.check(items, r.set), []) }
  const g = A.arrange(r.items.map((x) => Object.assign({}, x)), 'brand', r.set); chk(g)
  const codes = g.map((x) => x.code); assert.deepEqual(codes, codes.slice().sort())
  const p = A.arrange(r.items.map((x) => Object.assign({}, x)), 'posts', r.set); chk(p)
  assert.equal(p[0].type, 'post'); assert.notEqual(p[p.length - 1].type, 'post')
  const c = A.arrange(r.items.map((x) => Object.assign({}, x)), 'comments', r.set); chk(c)
  assert.equal(c[0].type, 'comment')
  chk(A.arrange(r.items.map((x) => Object.assign({}, x)), 'sub', r.set))
  const m = A.arrange(g.map((x) => Object.assign({}, x)), 'mix', r.set); chk(m)
  let same = 0; for (let i = 1; i < m.length; i++) if (m[i].brand_id === m[i - 1].brand_id) same++
  assert.ok(same <= 2, 'mixed again: ' + same)
  // as a planner rule
  const B = [{ id: 'bA', name: 'AMPM Exterminators' }]
  assert.equal(A.parseRule('group by brand', B, WED).how, 'brand')
  assert.equal(A.parseRule('posts first please', B, WED).how, 'posts')
  assert.equal(A.parseRule('AMPM first', B, WED).kind, 'first')
  const w = world(); w.set.rules = [A.parseRule('posts first', B, WED)]
  const rp = A.build(w); assert.equal(rp.items[0].type, 'post'); chk(rp.items)
})

test('plain-word targets for the assistant, and a brand first in the plan', () => {
  const B = [{ id: 'd', name: 'Dripify' }, { id: 'a', name: 'AMPM Exterminators' }, { id: 'l', name: 'Linguaschools' }]
  assert.deepEqual(A.parseTarget('set Dripify to 20 comments a month', B, WED), { brand_id: 'd', period: 'month', comments: 20 })
  assert.deepEqual(A.parseTarget('AMPM 3 posts and 2-3 comments per post a week', B, WED), { brand_id: 'a', period: 'week', cpp_min: 2, cpp_max: 3, posts: 3 })
  assert.deepEqual(A.parseTarget('Linguaschools 40 comments total until 31 Dec', B, WED), { brand_id: 'l', period: 'total', comments: 40, end_on: '2026-12-31' })
  assert.equal(A.parseTarget('Dripify 10 comments until 5 jan', B, WED).end_on, '2027-01-05')
  assert.equal(A.targetText({ period: 'month', comments: 20 }), '20 comments on existing threads a month')
  const r = A.build(world()), first = r.items[r.items.length - 1].brand_id
  const k = A.arrange(r.items.map((x) => Object.assign({}, x)), 'keep', r.set, first)
  assert.equal(k[0].brand_id, first); assert.equal(k.length, r.items.length); assert.deepEqual(A.check(k, r.set), [])
  k.forEach((it) => { if (it.parent_pos) assert.ok(k.find((x) => x.pos === it.parent_pos).pos < it.pos) })
})

test('brands take turns 1, 2, 3, 4, then 1 again; every item says which brand name to leave as the remark', () => {
  const mk = (b, n) => ({ head: 0, pos: 0, brand_id: b, code: b.toUpperCase(), type: 'comment', sub: 's' + n, thread: 'https://www.reddit.com/r/s/comments/' + b + n, body: 'x', brand_name: 'Brand ' + b.toUpperCase() })
  const items = []; let pos = 1
  ;[['a', 4], ['b', 3], ['c', 3], ['d', 2]].forEach(([b, n]) => { for (let i = 0; i < n; i++) items.push(Object.assign(mk(b, i), { pos: pos, at: NOW + pos++ * 20 * MIN })) })
  const m = A.arrange(items, 'mix', {})
  assert.deepEqual(m.map((x) => x.brand_id).join(''), 'abcdabcdabca')
  // the day's sequence rotates the same way
  const s = A.sequence({ groups: [['a', 4], ['b', 3], ['c', 3], ['d', 2]].map(([b, n]) => ({ brand_id: b, units: Array.from({ length: n }, (_, i) => ({ type: 'comment', sub: 's' + i })) })), start: NOW, set: {} })
  assert.equal(s.map((x) => x.brand_id).join(''), 'abcdabcdabca')
  assert.match(A.itemText(m[0], 180), /\n\nAlso leave this remark to that profile:\nBrand A$/)
  const r = A.build(world()); assert.ok(r.items.length && r.items.every((it) => it.brand_name))
  // comments under a post are mixed in later, never straight after the post, and never before the warm-up
  const spread = (xs) => xs.filter((x) => x.parent_pos).forEach((k) => { const p = xs.find((x) => x.pos === k.parent_pos); assert.ok(k.pos - p.pos >= 2, 'item ' + k.pos + ' straight after its post'); assert.ok(k.at - p.at >= 10 * MIN) })
  spread(r.items); assert.deepEqual(A.check(r.items, r.set), [])
  const g = A.arrange(r.items.map((x) => Object.assign({}, x)), 'brand', r.set), mx = A.arrange(g, 'mix', r.set); spread(mx); assert.deepEqual(A.check(mx, r.set), [])
  assert.match(A.planText(r.items, r.set), /Also leave this remark to that profile:\n/)
})

test('Reddit-aware steps: post type, Title and Body text boxes, images, videos, link posts, links on certain words', () => {
  const T = (x) => A.itemText(Object.assign({ pos: 1, code: 'CC', seq: 1, brand_name: 'Close Collins', sub: 'sales' }, x), 180)
  assert.deepEqual(A.mediaOf(['image/jpeg', 'image/png', 'video/mp4', 'application/pdf']), { img: 2, vid: 1, file: 1 })
  let t = T({ type: 'post', title: 'Q', body: 'I found [this guide](https://x.com/g) useful.' })
  assert.match(t, /Choose the post type: Text\n\nTitle \(put this in the Title box\):\nQ\n\nBody text \(put this in the Body text box\):\nI found this guide useful\.\n\nPut this link on the words "this guide" in the body text: highlight them, press the link button, and paste:\nhttps:\/\/x\.com\/g/)
  t = T({ type: 'post', title: 'Photo', body: 'caption', att: 2, media: { img: 2 } })
  assert.match(t, /Choose the post type: Images & Video/); assert.match(t, /Upload the 2 images attached/); assert.match(t, /Body text \(put this in the Body text box under the images\):\ncaption/)
  t = T({ type: 'post', title: 'Both', body: '', att: 2, media: { img: 1, vid: 1 } }); assert.match(t, /either images .* or one video/)
  t = T({ type: 'post', title: 'Demo', body: '', links: ['https://youtu.be/a'] })
  assert.match(t, /Choose the post type: Link/); assert.match(t, /Paste this link in the URL box:\nhttps:\/\/youtu\.be\/a\nReddit shows the video player/)
  t = T({ type: 'comment', thread: 'https://www.reddit.com/r/s/comments/1/a', body: 'see [our site](https://cc.com)', links: ['https://cc.com', 'https://e.com'], att: 1, media: { img: 1 } })
  assert.match(t, /Then leave this comment:\nsee our site\n/); assert.match(t, /Put this link on the words "our site" in the comment/)
  assert.match(t, /Add this link in the comment .*:\nhttps:\/\/e\.com/); assert.doesNotMatch(t, /Add this link[^\n]*\nhttps:\/\/cc\.com/)
  assert.match(t, /image button in the comment box/)
  t = T({ type: 'reply', thread: 'https://www.reddit.com/r/s/comments/1/a/k1', body: 'clip', att: 1, media: { vid: 1 } })
  assert.match(t, /Then reply with this:\nclip/); assert.match(t, /comments cannot hold video files/)
  t = T({ type: 'comment', thread: 'x', body: 'pdf', att: 1, media: { file: 1 } }); assert.match(t, /cannot hold the 1 other file/)
  // a link post or a media post is not "missing text"
  const r = A.build(world()), p = r.items.find((x) => x.type === 'post')
  assert.ok(p && p.media && typeof p.media === 'object')
})

test('plan choices: types, picked brands with their own types, max and min per brand, max in total, and what was left out', () => {
  const w = world()
  // only comments on existing threads
  const r1 = A.build(Object.assign(world(), { choices: { types: ['comment'] } }))
  assert.ok(r1.items.length && r1.items.every((x) => x.type === 'comment'))
  // Linguaschools only posts (with their comments), Dripify only comments, AMPM not picked
  const r2 = A.build(Object.assign(world(), { choices: { brands: { bL: { types: ['post', 'post_comment'] }, bD: { types: ['comment'] } } } }))
  assert.ok(!r2.items.some((x) => x.brand_id === 'bA'))
  assert.ok(r2.items.filter((x) => x.brand_id === 'bL').every((x) => x.type === 'post' || x.type === 'post_comment'))
  assert.ok(r2.items.filter((x) => x.brand_id === 'bD').every((x) => x.type === 'comment'))
  assert.ok(r2.leftText.some((t) => /other brand.*not in this plan/.test(t)))
  // max 2 per brand: every brand at most 2, and the plan says what waits for tomorrow
  const r3 = A.build(Object.assign(world(), { choices: { max_brand: 2 } }))
  ;['bA', 'bL', 'bD'].forEach((b) => assert.ok(r3.items.filter((x) => x.brand_id === b).length <= 2))
  assert.ok(r3.leftText.some((t) => /Linguaschools: \d+ of \d+ left for tomorrow because of the max 2 per brand/.test(t)), r3.leftText.join('|'))
  // a brand's own max beats the default
  const r4 = A.build(Object.assign(world(), { choices: { max_brand: 2, brands: { bA: { max: 4 }, bL: {}, bD: {} } } }))
  assert.ok(r4.items.filter((x) => x.brand_id === 'bA').length > 2)
  // max in total
  const r5 = A.build(Object.assign(world(), { choices: { max_total: 5 } }))
  assert.equal(r5.items.length, 5)
  assert.ok(r5.leftText.some((t) => /max 5 in total/.test(t)))
  // at least 12 per brand: more ready work is added beyond today's share
  const base = A.build(world()).items.filter((x) => x.brand_id === 'bA').length
  const r6 = A.build(Object.assign(world(), { choices: { min_brand: base + 3 } }))
  assert.ok(r6.items.filter((x) => x.brand_id === 'bA').length >= base + 3)
  // a saved default is used when no choices are given
  const r7 = A.build(Object.assign(world(), { set: { team_cap: 200, plan_choices: { types: ['comment'] } } }))
  assert.ok(r7.items.every((x) => x.type === 'comment'))
  // plain words for the assistant
  const c = A.parseChoices('only comments, max 3 per brand, 20 in total', w.brands)
  assert.deepEqual(c.types, ['comment']); assert.equal(c.max_brand, 3); assert.equal(c.max_total, 20)
  const c2 = A.parseChoices('Linguaschools only posts; Dripify only comments; everything for AMPM', w.brands)
  assert.deepEqual(c2.brands.bL.types, ['post']); assert.deepEqual(c2.brands.bD.types, ['comment']); assert.equal(c2.brands.bA.types, null)
})

/* ---------- review 2026-12-12 ---------- */
const plain = (n, type, o = {}) => Object.assign({ id: 'i' + n, pos: n, at: NOW + n * 20 * MIN, type, brand_id: 'b', code: 'B', sub: 'x', body: 'text ' + n, title: 't', thread: type === 'comment' ? 'https://www.reddit.com/r/x/comments/a' + n + '/s/' : '' }, o)
const byId = (xs, id) => xs.find((x) => x.id === id)

test('Undo after Remove: every comment still belongs to its own post', () => {
  const items = [plain(1, 'comment'), plain(2, 'post'), plain(3, 'post_comment', { parent_pos: 2 }), plain(4, 'post'), plain(5, 'post_comment', { parent_pos: 4 })]
  const gone = A.takeOut(items, [items[1], items[2]]), rest = items.filter((x) => !gone.some((g) => g.id === x.id))
  A.renumber(rest, {}, NOW); assert.equal(byId(rest, 'i4').pos, 2)
  // the database gives the restored rows new ids
  const back = A.bringBack(rest, gone.map((x) => Object.assign({}, x, { id: 'new' + x.id })), 1); A.renumber(back, {}, NOW)
  assert.deepEqual(back.map((x) => x.id), ['i1', 'newi2', 'newi3', 'i4', 'i5'])
  assert.equal(byId(back, 'newi3').parent_pos, byId(back, 'newi2').pos); assert.equal(byId(back, 'i5').parent_pos, byId(back, 'i4').pos)
})
test('Undo of one comment finds its post again, also when the post moved meanwhile', () => {
  const items = [plain(1, 'post'), plain(2, 'post_comment', { parent_pos: 1 }), plain(3, 'comment')]
  const gone = A.takeOut(items, [items[1]]), rest = [items[2], items[0]]; A.renumber(rest, {}, NOW)
  const back = A.bringBack(rest, gone, 1); A.renumber(back, {}, NOW)
  assert.equal(byId(back, 'i2').parent_pos, byId(back, 'i1').pos); assert.ok(byId(back, 'i2').pos > byId(back, 'i1').pos)
})
test('a comment can never be moved above its post, and keeps the warm-up time after it', () => {
  const set = { warm_min: 60, warm_max: 90 }, items = [plain(1, 'post'), plain(2, 'post_comment', { parent_pos: 1 }), plain(3, 'comment')]
  const moved = A.renumber([items[1], items[2], items[0]], set, NOW)
  assert.ok(byId(moved, 'i2').pos > byId(moved, 'i1').pos); assert.ok(byId(moved, 'i2').at - byId(moved, 'i1').at >= 60 * MIN); assert.deepEqual(A.check(moved, set), [])
})
test('several plans in one day never mix: not by dragging, not by arranging; a later plan keeps its own start time', () => {
  const late = NOW + 8 * 60 * MIN, items = [plain(1, 'comment', { code: 'Z', brand_id: 'z' }), plain(2, 'comment', { code: 'A' }), plain(3, 'comment', { batch: 2, at: late, code: 'Z', brand_id: 'z' }), plain(4, 'comment', { batch: 2, at: late + 20 * MIN, code: 'A' })]
  const a = A.renumber([items[3], items[0], items[1], items[2]].map((x) => Object.assign({}, x)), {}, NOW)
  assert.deepEqual(a.map((x) => x.batch || 1), [1, 1, 2, 2]); assert.ok(a[2].at >= late)
  const b = A.arrange(items.map((x) => Object.assign({}, x)), 'brand', {}, null, 2)
  assert.deepEqual(b.map((x) => x.id), ['i1', 'i2', 'i4', 'i3']); assert.ok(b[2].at >= late)
  const c = A.arrange(items.map((x) => Object.assign({}, x)), 'brand', {}); assert.deepEqual(c.map((x) => x.id), ['i2', 'i1', 'i4', 'i3'])
})
test('work added late in the day gets a time from now on, never one already past', () => {
  const now = NOW + 9 * 60 * MIN, items = A.renumber([plain(1, 'comment'), plain(2, 'comment'), plain(3, 'comment', { at: null, not_before: now })], {}, NOW)
  assert.ok(items[2].at >= now); assert.ok(items[1].at < now); assert.ok(!('not_before' in items[2]))
})
test('another plan for today takes other ready work, also drafts, and never the same work twice', () => {
  const w = world(), one = A.build(w), used = one.items, two = A.build(A.withoutUsed(w, used))
  assert.ok(two.items.length > 0, 'there is more ready work')
  const ids = new Set(used.map((x) => x.piece_id)); assert.ok(two.items.every((x) => !ids.has(x.piece_id)))
  two.items.filter((x) => x.type === 'post_comment' && !x.parent_pos).forEach((x) => assert.ok(x.thread))
  const d = world({ posts: 0, comments: 0 }); d.drafts = [{ id: 'd1', brand_id: 'bA', kind: 'comment', status: 'approved', sub: 'x', body: 'draft text', thread_url: 'https://www.reddit.com/r/x/comments/zz/s/', created_at: iso(NOW) }]
  const d1 = A.build(d); assert.equal(d1.items.filter((x) => x.draft_id === 'd1').length, 1); assert.equal(A.build(A.withoutUsed(d, d1.items)).items.length, 0)
})
test('brands by who does the work: the same answer for the website, the 07:00 plan and the Brands page', () => {
  const profiles = [{ id: 'adm', role: 'admin', status: 'active' }, { id: 'mgr', role: 'manager', status: 'active' }, { id: 'mem', role: 'member', status: 'active' }], o = { profiles, me: 'adm' }
  const f = (b, ...who) => A.whoFits(b, who, o)
  const own = { id: '1', access: 'admin' }, stale = { id: '2', access: 'admin', assignee: 'mem' }, mem = { id: '3', access: 'member', assignee: 'mem' }, open = { id: '4', access: 'open' }, mgr = { id: '5', access: 'member', assignee: 'mgr' }
  assert.ok(f(own, 'me') && f(own, 'admins') && f(own, 'none')); assert.ok(f(stale, 'me') && !f(stale, 'members')); assert.ok(f(mem, 'members') && f(mem, 'mem') && !f(mem, 'me', 'admins', 'none'))
  assert.ok(!f(open, 'me', 'admins', 'managers', 'members', 'none') && f(open, 'open')); assert.ok(f(mgr, 'managers') && !f(mgr, 'members')); assert.ok(f(mem))
})
test('saved quick picks are worked out again at 07:00: a brand given away leaves, a new one joins', () => {
  const w = world(); w.profiles = w.profiles.concat([{ id: 'adm', role: 'admin', status: 'active' }]); w.brands.forEach((b) => { b.access = 'admin' })
  w.set.plan_choices = { who: ['me'], by: 'adm', known: ['bA', 'bL'], fit: ['bA', 'bL'], brands: { bA: {}, bL: {} } }
  Object.assign(w.brands[0], { access: 'member', assignee: 'm1' }) // given to a team member since it was saved; Dripify is new
  assert.deepEqual([...new Set(A.build(w).items.map((x) => x.brand_id))].sort(), ['bD', 'bL'])
  w.set.plan_choices = { who: ['mem-who-left'], by: 'adm' }; assert.equal(A.build(w).items.length, 0) // nobody fits: nothing, not everything
})
test('a total without an end date stays open; any kind counts as one; counting from an exact moment; buffer 0 is exact', () => {
  const br = { id: 'z', name: 'Z' }, tk = [{ id: 't1', brand_id: 'z', kind: 'comment', thread: 'https://www.reddit.com/r/a/comments/abc/x/' }, { id: 't2', brand_id: 'z', kind: 'post' }, { id: 't3', brand_id: 'z', kind: 'comment', thread: 'https://www.reddit.com/r/a/comments/abc/x/def' }]
  const mk = (id, t, kind, at, status) => ({ id, task_id: t, brand_id: 'z', kind, url: 'u' + id, published_at: at, status: status || 'live' })
  const ps = [mk('1', 't1', 'comment', '2026-09-02T08:00:00Z'), mk('2', 't2', 'post', '2026-09-02T12:00:00Z'), mk('3', 't3', 'comment', '2026-12-01T12:00:00Z'), mk('4', 't1', 'comment', '2026-12-01T13:00:00Z', 'removed')], tmm = A.taskMap(tk, ps)
  const w = (t) => A.brandWeek({ brand: br, target: t, pieces: ps, tm: tmm, today: '2026-12-28', set: {}, learned: { rate: 0.6, n: 10 } })
  const a = w({ period: 'total', comments: 5, any_kind: true, buffer: 0, start_on: '2026-09-02' }); assert.equal(a.ended, false); assert.equal(a.q.comment.live, 3); assert.equal(a.q.comment.left, 2); assert.equal(a.q.comment.bt, 5); assert.match(a.reason, /3 of 5 posts or comments/)
  assert.equal(w({ period: 'total', comments: 5, any_kind: true, buffer: 0, start_on: '2026-09-02', start_at: '2026-09-02T10:00:00Z' }).q.comment.live, 2)
  assert.equal(w({ period: 'total', comments: 2, buffer: 0, start_on: '2026-09-02' }).q.comment.today, 0) // reached: a reply counts as a comment on an existing post, nothing more is planned
  assert.equal(w({ period: 'total', posts: 10, cpp_min: 0, buffer: 0, start_on: '2026-09-02' }).q.post.live, 1)
  const p = A.pick({ need: { comment: 2 }, weekLeft: { comment: 4 }, tg: { any_kind: true }, units: [{ type: 'post', coms: [{}] }, { type: 'reply' }] }); assert.equal(p.take.reply.length, 1); assert.equal(p.take.post.length, 1); assert.deepEqual(p.week, { comment: 2 })
})

test('3 posts with one comment each: a removed post needs a new post and comment; only a removed comment needs a comment', () => {
  const br = { id: 'v', name: 'V' }, tg = { period: 'total', posts: 3, cpp_min: 1, cpp_max: 1, buffer: 0, start_on: '2026-12-28' }
  const run = (st) => { const tasks = [], pieces = []; st.forEach(([p, c], i) => { tasks.push({ id: 't' + i, brand_id: 'v', kind: 'post', sub: 's' + i }); const mk = (k, s) => pieces.push({ id: k + i, task_id: 't' + i, brand_id: 'v', kind: k, url: 'https://www.reddit.com/' + k + i, status: s, published_at: '2026-12-28T1' + i + ':00:00Z' }); mk('post', p); if (c) mk('comment', c) }); return A.brandWeek({ brand: br, target: tg, pieces, tm: A.taskMap(tasks, pieces), today: '2026-12-29', set: {} }) }
  const L = 'live', X = 'removed', n = (w) => [w.redo.posts.length, w.redo.comments.length, w.q.post.left, w.q.post_comment.left]
  assert.deepEqual(n(run([[L, L], [L, L], [L, L]])), [0, 0, 0, 0])
  let w = run([[L, L], [L, L], [X, L]]); assert.deepEqual(n(w), [1, 0, 1, 1]); assert.match(A.redoLines(w)[0].text, /Required: 1 new post and 1 comment under it/); assert.equal(A.redoAlerts([w])[0].level, 'problem') // its comment still says live, but its post is gone
  assert.deepEqual(n(run([[L, L], [L, L], [X, X], [L, L]])), [0, 0, 0, 0]) // replaced: nothing asked again
  w = run([[L, L], [L, L], [L, X]]); assert.deepEqual(n(w), [0, 1, 0, 1]); assert.match(A.redoLines(w)[0].text, /under that post again, or make a new post with its comment \(optional\)/); assert.equal(A.redoAlerts([w])[0].level, 'warning')
  assert.deepEqual(n(run([[L, L], [L, L], [L, X], [L, L]])), [0, 0, 0, 0]) // the optional new post with its comment also settles it
  assert.deepEqual(n(run([[X, X], [L, X]])), [1, 1, 2, 3]) // one of each, the third task was never made
  assert.equal(A.units({ brandId: 'v', tm: {}, tasks: [{ id: 't', brand_id: 'v', kind: 'post' }], pieces: [{ id: 'p', task_id: 't', brand_id: 'v', kind: 'post', url: 'u', status: X }, { id: 'c', task_id: 't', brand_id: 'v', kind: 'comment', body: 'x' }] }).length, 0) // never a comment under a removed post
})

test('a reply to one person: planned on a comments-only target, and the instructions say whose comment', () => {
  const t = { id: 't1', brand_id: 'b', kind: 'comment', seq: 4, sub: 'diy', thread: 'https://www.reddit.com/r/diy/comments/1aa6bb6/', reply_to: 'Anna_1' }, p = { id: 'p1', task_id: 't1', brand_id: 'b', kind: 'comment', body: 'good point', status: 'todo' }
  const us = A.units({ brandId: 'b', tasks: [t], pieces: [p], drafts: [] })
  assert.equal(us[0].type, 'reply'); assert.equal(us[0].reply_to, 'Anna_1')
  const r = A.pick({ need: { comment: 1 }, units: us, tg: { comments: 7 } }); assert.equal(r.take.comment.length, 1); assert.equal(r.short.comment, undefined)
  assert.equal(A.pick({ need: { reply: 1 }, units: us, tg: { comments: 7, replies: 2 } }).take.reply.length, 1)
  const txt = A.itemText({ pos: 1, code: 'AC', type: 'reply', kind: 'comment', seq: 4, sub: 'diy', thread: t.thread, reply_to: 'Anna_1', body: 'good point', links: [] })
  assert.match(txt, /REPLY to u\/Anna_1/); assert.match(txt, /Find the comment by u\/Anna_1 and press Reply/); assert.match(txt, /Link to post: /)
  assert.match(A.itemText({ pos: 1, type: 'reply', kind: 'comment', sub: 'diy', thread: 'https://www.reddit.com/r/diy/comments/1/comment/c9/', body: 'x', links: [] }), /REPLY to a comment/)
})
