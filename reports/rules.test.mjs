// node --test   (run inside the reports folder)
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as R from './rules.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const P = (id, sub = 'x') => 'https://www.reddit.com/r/' + sub + '/comments/' + id + '/some_title/'
const C = (id, c, sub = 'x') => 'https://www.reddit.com/r/' + sub + '/comments/' + id + '/comment/' + c + '/'
const NOW = Date.parse('2026-12-01T09:00:00Z')
const DAY = 864e5
const live = [{ t: NOW - 5 * DAY, s: 'live' }]
const gone = [{ t: NOW - 5 * DAY, s: 'live' }, { t: NOW - 4 * DAY, s: 'removed', m: 'api: shown as [removed] in the thread' }]
let n = 0
const piece = (o) => ({ id: 'p' + (++n), brand_id: 'B', status: 'live', hist: live, published_at: '2026-11-28T10:00:00Z', score: 3, ...o })

/* ---------- dates ---------- */
test('dates are Nairobi days: 22:30 UTC is already the next day in Nairobi', () => {
  assert.equal(R.nbDay('2026-11-30T22:30:00Z'), '2026-12-01')
  assert.equal(R.nbDay('2026-11-30T20:59:59Z'), '2026-11-30')
  assert.equal(R.nbDay(''), '')
})
test('presets: this week starts Monday, last 14 days, this month (Nairobi)', () => {
  const tue = Date.parse('2026-12-01T09:00:00Z') // Tuesday
  assert.deepEqual(R.rangeOf('week', '', '', tue), ['2026-11-30', '2026-12-01'])
  assert.deepEqual(R.rangeOf('two', '', '', tue), ['2026-11-18', '2026-12-01'])
  assert.deepEqual(R.rangeOf('month', '', '', tue), ['2026-12-01', '2026-12-01'])
  assert.deepEqual(R.rangeOf('today', '', '', Date.parse('2026-11-30T22:00:00Z')), ['2026-12-01', '2026-12-01'])
  assert.deepEqual(R.rangeOf('custom', '2026-11-01', '', tue), ['2026-11-01', '2026-12-01'])
})
test('work published late in the evening UTC lands on the right Nairobi day', () => {
  const rows = R.buildRows({ pieces: [piece({ kind: 'comment', url: C('aaa', 'c1'), published_at: '2026-11-30T21:30:00Z' })], from: '2026-12-01', to: '2026-12-01', now: NOW })
  assert.equal(rows.length, 1); assert.equal(rows[0].date, '2026-12-01')
  assert.equal(R.buildRows({ pieces: [piece({ kind: 'comment', url: C('aaa', 'c1'), published_at: '2026-11-30T20:30:00Z' })], from: '2026-12-01', to: '2026-12-01', now: NOW }).length, 0)
})

/* ---------- links ---------- */
test('link helpers read every Reddit link shape', () => {
  assert.equal(R.commentIdOf(C('1xqvwj7', '19te42uc25ucj')), '19te42uc25ucj')
  assert.equal(R.commentIdOf('https://www.reddit.com/r/MarketFit/comments/1xjck51/is_there_any/19shd9iyvkegw'), '19shd9iyvkegw')
  assert.equal(R.commentIdOf(P('abc')), '')
  assert.equal(R.postIdOf('https://old.reddit.com/r/a/comments/AbC12/x/'), 'abc12')
  assert.equal(R.keyOf('https://old.reddit.com/r/a/comments/abc/t/k9/?utm=1'), R.keyOf('https://www.reddit.com/r/a/comments/abc/comment/k9'))
  assert.ok(R.isShare('https://www.reddit.com/r/Dallas/s/neBkA5diZX'))
})

/* ---------- live / deleted / not sure ---------- */
test('status rules: proof wins, "no proof" never decides, not sure is never deleted', () => {
  const T = (h, pub = '2026-11-01T00:00:00Z') => R.truthOf(h, pub, NOW).s
  assert.equal(T(live), 'live')
  assert.equal(T(gone), 'removed')
  assert.equal(T([{ t: 1, s: 'removed', m: 'report check: shown as [removed] to visitors on Reddit (Comment is no longer live (checked on the page))' }]), 'checking', 'the old page check is not proof')
  assert.equal(T([{ t: 1, s: 'live' }, { t: 2, s: 'removed', m: 'report check: shown as [removed] to visitors (checked on the page)' }]), 'checking', 'a newer unproven deleted puts an older live in doubt')
  assert.equal(T([{ t: 1, s: 'removed' }, { t: 2, s: 'live', m: 'by hand' }]), 'live', 'a newer live wins over an old blank deleted')
  assert.equal(T([{ t: 1, s: 'removed', m: 'no proof this time, so the last proven answer is kept (x)' }]), 'checking')
  assert.equal(T([{ t: 1, s: 'removed' }]), 'checking', 'an old entry with no reason is not proof (real case: two live share-link posts)')
  assert.equal(T([{ t: 1, s: 'removed', m: 'logged-out view: shown as [removed]' }]), 'removed')
  assert.equal(T([{ t: 1, s: 'removed', m: 'marked deleted by hand' }]), 'removed')
  assert.equal(T([{ t: 1, s: 'error', m: 'HTTP 500' }]), 'checking')
  assert.equal(T([], new Date(NOW - 3600e3).toISOString()), 'live', 'just added: live for its first day')
  assert.equal(T([{ t: 1, s: 'live' }, { t: 2, s: 'removed', m: 'api: shown as [deleted] in the thread' }, { t: 3, s: 'live', m: 'no proof this time' }]), 'removed')
})
test('one answer for everyone: a page check decides; the data feed cannot flip it back, only reopen it after a day', () => {
  const H = (ms) => NOW - ms
  const T = (h) => R.truthOf(h, '2026-11-01T00:00:00Z', NOW).s
  const pageGone = { t: H(3600e3), s: 'removed', m: 'page check: shown as [removed] to a logged-out visitor' }
  const apiLive = { t: H(600e3), s: 'live', m: 'api' }
  assert.equal(T([pageGone, apiLive]), 'removed', 'teammate check (data feed) right after a page check: the page stands')
  assert.equal(T([{ ...pageGone, t: H(3 * DAY) }, apiLive]), 'checking', 'a day later the disagreement reopens it for a page check')
  assert.equal(T([{ t: H(DAY), s: 'live', m: 'page check: seen live by a logged-out visitor' }, { t: H(1000), s: 'removed', m: 'api: shown as [removed]' }]), 'live')
  assert.equal(T([{ t: 1, s: 'live', m: 'report check: seen live on Reddit by a logged-out visitor' }]), 'live')
  assert.equal(T([{ t: 1, s: 'removed', m: 'page check: shown as [removed] to a logged-out visitor' }, { t: 2, s: 'live', m: 'by hand' }]), 'live', 'a person marking it by hand decides')
  assert.equal(T([{ t: 1, s: 'removed', m: 'report check: shown as [removed] (checked on the page)' }, apiLive]), 'live', 'the old buggy page check is not a page check')
})
test('a deleted profile is not a deleted comment: only the text decides', () => {
  assert.equal(R.commentSeen('Real words here'), 'live'); assert.equal(R.commentSeen('[deleted]'), 'removed'); assert.equal(R.commentSeen(' [removed] '), 'removed')
  assert.equal(R.commentSeen('[ Removed by Reddit on account of violating the content policy ]'), 'removed'); assert.equal(R.commentSeen(''), 'unknown')
  assert.equal(R.commentSeen('My comment was [deleted] last week, any idea?'), 'live')
  assert.equal(R.postSeen({ title: 'T', selftext: 'words', author: '[deleted]' }), 'live', 'profile gone, post still readable')
  assert.equal(R.postSeen({ title: 'T', selftext: '', author: '[deleted]' }), 'unknown', 'nothing to judge by: the page is opened')
  assert.equal(R.postSeen({ title: 'T', selftext: '[deleted]', author: '[deleted]' }), 'removed')
  assert.equal(R.postSeen({ title: 'T', selftext: '', author: 'bob' }), 'live', 'a title-only post'); assert.equal(R.postSeen({ title: 'T', removed_by_category: 'moderator' }), 'removed'); assert.equal(R.postSeen(null), 'unknown')
})
test('the opened page: own text decides, not the author line', () => {
  const c = (o) => R.pageSeen({ found: true, kind: 'comment', hasBody: true, ...o }), p = (o) => R.pageSeen({ found: true, kind: 'post', ...o })
  assert.equal(c({ author: '[deleted]', body: 'Still here', text: '[deleted] 2d ago Still here' }), 'live')
  assert.equal(c({ author: '[deleted]', body: 'Still here', flag: true, text: '[deleted] Still here' }), 'live')
  assert.equal(c({ author: '[deleted]', body: '[deleted]', text: '[deleted] 2d ago [deleted]' }), 'removed')
  assert.equal(c({ body: 'Comment removed by moderator', text: 'x' }), 'removed'); assert.equal(c({ body: 'Comment deleted by user', text: 'x' }), 'removed')
  assert.equal(c({ body: '', media: true, text: 'bob' }), 'live'); assert.equal(c({ hasBody: false, flag: true, text: 'x' }), 'removed')
  assert.equal(c({ hasBody: false, author: '[deleted]', text: '[deleted] 2d ago' }), 'unknown'); assert.equal(R.pageSeen({ found: false }), 'unknown')
  assert.equal(p({ author: '[deleted]', hasBody: true, body: 'My story', text: 'r/x Title My story' }), 'live')
  assert.equal(p({ hasBody: true, body: 'Why was my post removed by the moderators?', text: 'Title Why was my post removed by the moderators?' }), 'live', 'words about removal are not a removal')
  assert.equal(p({ hasBody: false, text: 'Title Sorry, this post has been removed by the moderators of r/x.' }), 'removed')
  assert.equal(p({ hasBody: false, text: 'Title Sorry, this post was deleted by the person who originally posted it.' }), 'removed')
})
test('weak old proof does not count any more; the whole thread read does', () => {
  const T = (m) => R.truthOf([{ t: 1, s: 'removed', m }], '2026-11-01T00:00:00Z', NOW).s
  assert.equal(T("api: not on u/bob's profile any more (deleted by the account, or the account was suspended) [u/bob: account not found]"), 'checking')
  assert.equal(T('api: shown as [removed] or [deleted] (the post)'), 'checking'); assert.equal(T('api: shown as [removed] (the post)'), 'removed')
  assert.equal(T("api: the comment was not in the API answer (the API gave all 1 of the post's 2 comments and it is not among them)"), 'checking')
  assert.equal(T("api: the comment was not in the API answer (the API gave all 12 of the post's 12 comments and it is not among them)"), 'removed')
  assert.equal(R.truthOf([{ t: 1, s: 'removed', m: 'page check: shown as [removed]' }, { t: 2, s: 'checking', m: 'checked again with the new rule' }], '2026-11-01T00:00:00Z', NOW).s, 'checking')
})
test('date presets include past 7 days and all time', () => {
  const tue = Date.parse('2026-12-01T09:00:00Z')
  assert.deepEqual(R.rangeOf('d7', '', '', tue), ['2026-11-25', '2026-12-01'])
  assert.deepEqual(R.rangeOf('all', '', '', tue), ['', '2026-12-01'])
})
test('decide: a logged-out [removed] counts as deleted; the exact page wins; unsure stays unsure', () => {
  assert.equal(R.decide({ page: 'removed', api: 'live' }), 'removed')
  assert.equal(R.decide({ page: 'live', api: 'removed' }), 'live')
  assert.equal(R.decide({ api: 'live' }), 'live')
  assert.equal(R.decide({ saved: { s: 'removed', proven: true } }), 'removed')
  assert.equal(R.decide({ saved: { s: 'removed', proven: false } }), 'unsure')
  assert.equal(R.decide({ saved: { s: 'checking', proven: false } }), 'unsure')
  assert.equal(R.decide({}), 'unsure')
})
test('the checker functions carry the exact same truth rule', () => {
  const block = (f) => { const t = fs.readFileSync(f, 'utf8'); const m = t.match(/\/\/ <truth>[^\n]*\n([\s\S]*?)\/\/ <\/truth>/); assert.ok(m, 'truth block missing in ' + f); return m[1].replace(/:\s*any(\[\])?/g, '').replace(/\s+/g, ' ').trim() }
  const mine = block(path.join(HERE, 'rules.js'))
  for (const f of ['reddit-api', 'hyper-service']) assert.equal(block(path.join(HERE, '..', 'supabase', 'functions', f, 'index.ts')), mine, f + ' differs from reports/rules.js')
})

/* ---------- pairing: every task shape ---------- */
test('a post on its own is a post, once, with its own row', () => {
  const rows = R.buildRows({ tasks: [{ id: 't1' }], pieces: [piece({ task_id: 't1', kind: 'post', url: P('aaa') })], now: NOW })
  assert.equal(rows.length, 1); assert.equal(rows[0].kind, 'post'); assert.equal(rows[0].comment, ''); assert.ok(rows[0].on)
  assert.deepEqual(R.headings(R.groupItems(rows)).map((h) => h.h), ['POST 1'])
})
test('our post + our comments under it (same task) -> the post, then its comments grouped', () => {
  const ps = [piece({ task_id: 't1', kind: 'post', url: P('aaa') }), piece({ task_id: 't1', kind: 'comment', url: C('aaa', 'c1') }), piece({ task_id: 't1', kind: 'comment', url: C('aaa', 'c2'), published_at: '2026-11-28T11:00:00Z' })]
  const rows = R.buildRows({ tasks: [{ id: 't1' }], pieces: ps, now: NOW })
  assert.equal(rows.length, 3, 'the post is no longer hidden behind its comments')
  assert.ok(rows.filter((r) => r.kind === 'comment').every((r) => r.own_post && r.post === P('aaa')))
  assert.deepEqual(R.headings(R.groupItems(rows)).map((h) => h.h), ['POST 1', 'COMMENT 1 OF 2 UNDER POST 1', 'COMMENT 2 OF 2 UNDER POST 1'])
})
test('our post in one task and our comments under it in other tasks still group together', () => {
  const ps = [piece({ task_id: 't2', kind: 'comment', url: C('aaa', 'c9'), published_at: '2026-11-27T10:00:00Z' }), piece({ task_id: 't1', kind: 'post', url: P('aaa') })]
  const g = R.groupItems(R.buildRows({ pieces: ps, now: NOW }))
  assert.deepEqual(R.headings(g).map((h) => h.h), ['POST 1', 'COMMENT 1 OF 1 UNDER POST 1'])
})
test('a comment under someone else\'s post', () => {
  const rows = R.buildRows({ tasks: [{ id: 't1', thread: P('zzz') }], pieces: [piece({ task_id: 't1', kind: 'comment', url: C('zzz', 'k1') })], now: NOW })
  assert.equal(rows[0].post, 'https://www.reddit.com/r/x/comments/zzz/'); assert.equal(rows[0].own_post, false)
  assert.deepEqual(R.headings(R.groupItems(rows)).map((h) => h.h), ['COMMENT 1'])
})
test('several comments under one post by someone else stay together', () => {
  const ps = ['k1', 'k2', 'k3'].map((c, i) => piece({ task_id: 't1', kind: 'comment', url: C('zzz', c), published_at: '2026-11-2' + (5 + i) + 'T10:00:00Z' })).concat([piece({ task_id: 't9', kind: 'comment', url: C('yyy', 'j1'), published_at: '2026-11-26T12:00:00Z' })])
  const h = R.headings(R.groupItems(R.buildRows({ pieces: ps, now: NOW }))).map((x) => x.h)
  assert.deepEqual(h, ['COMMENT 1 · 1 OF 3 ON THE SAME POST', 'COMMENT 2 · 2 OF 3 ON THE SAME POST', 'COMMENT 3 · 3 OF 3 ON THE SAME POST', 'COMMENT 4'])
})
test('a comment whose task points at a different thread is paired with its OWN post (real case)', () => {
  const ps = [piece({ task_id: 't1', kind: 'post', url: P('1xsj8id') }), piece({ task_id: 't1', kind: 'comment', url: C('1xvei88', '19sv6p3m7pjwk') })]
  const rows = R.buildRows({ tasks: [{ id: 't1', thread: P('1xsj8id') }], pieces: ps, now: NOW })
  const c = rows.find((r) => r.kind === 'comment')
  assert.equal(R.postIdOf(c.post), '1xvei88'); assert.equal(c.own_post, false)
  assert.equal(rows.filter((r) => r.kind === 'post').length, 1, 'the task\'s post is still shown on its own')
})
test('a comment whose own post was removed: left out of a live report with the reason, deleted in a full report', () => {
  const ps = [piece({ task_id: 't1', kind: 'post', url: P('aaa'), status: 'removed', hist: gone }), piece({ task_id: 't1', kind: 'comment', url: C('aaa', 'c1') })]
  const L = R.buildRows({ pieces: ps, inc: 'live', now: NOW }), c = L.find((r) => r.kind === 'comment')
  assert.equal(c.on, false); assert.match(c.why, /post was deleted/)
  const A = R.buildRows({ pieces: ps, inc: 'all', now: NOW }), c2 = A.find((r) => r.kind === 'comment')
  assert.equal(c2.on, true); assert.equal(c2.truth, 'removed'); assert.equal(c2.what, 'post')
  assert.deepEqual(R.headings(R.groupItems(A)).map((h) => h.h), ['POST 1', 'COMMENT 1 OF 1 UNDER POST 1'])
})
test('not sure is included in a live report (checked again), never shown as deleted', () => {
  const ps = [piece({ kind: 'comment', url: C('aaa', 'c1'), status: 'removed', hist: [{ t: 1, s: 'removed', m: 'report check: shown as [removed] (checked on the page)' }] })]
  const r = R.buildRows({ pieces: ps, inc: 'live', now: NOW })[0]
  assert.equal(r.on, true); assert.equal(r.truth, 'checking'); assert.match(r.why, /Not sure/)
  assert.equal(R.buildRows({ pieces: ps, inc: 'gone', now: NOW })[0].on, false)
})
test('each link appears once, even when saved twice or written differently', () => {
  const ps = [piece({ kind: 'comment', url: C('aaa', 'c1') }), piece({ kind: 'comment', url: 'https://old.reddit.com/r/x/comments/aaa/t/c1/?utm_source=share' })]
  assert.equal(R.buildRows({ pieces: ps, now: NOW }).length, 1)
  assert.equal(R.groupItems([{ post: P('a'), comment: C('a', 'x') }, { post: P('a'), comment: C('a', 'x') + '?x=1' }]).length, 1)
})
test('trashed tasks, drafts (todo), other brands and work outside the dates are left out', () => {
  const ps = [piece({ task_id: 'tt', kind: 'comment', url: C('a', 'k1') }), piece({ kind: 'comment', url: C('b', 'k2'), status: 'todo' }), piece({ kind: 'comment', url: C('c', 'k3'), brand_id: 'OTHER' }), piece({ kind: 'comment', url: C('d', 'k4'), published_at: '2026-10-01T10:00:00Z' })]
  assert.equal(R.buildRows({ tasks: [{ id: 'tt', trashed_at: '2026-11-29' }], pieces: ps, brandId: 'B', from: '2026-11-01', to: '2026-12-01', now: NOW }).length, 0)
})
test('counts for the cover: posts, comments, live, deleted, upvotes, communities', () => {
  const c = R.counts([{ kind: 'post', post: P('a', 's1'), score: 10 }, { post: P('a', 's1'), comment: C('a', 'k', 's1'), score: 4 }, { post: P('b', 's2'), comment: C('b', 'j', 's2'), gone: true, score: 99 }])
  assert.deepEqual(c, { nPost: 1, nCom: 2, live: 2, deleted: 1, upvotes: 14, subs: 2 })
})

/* ---------- retries ---------- */
test('retry rules: network, proxy, blocks and not-sure are retried; deleted and bad links are final', () => {
  for (const r of ['Network or proxy problem: x', 'Could not capture the page. screenshot: page.goto: net::ERR_SOCKS_CONNECTION_FAILED', 'Reddit asked us to slow down', 'Not sure yet whether it is live', 'Needs manual check: could not capture the page. Each attempt: screenshot: our comment was not found on the page']) assert.ok(R.retryable(r), r)
  for (const r of ['Comment is no longer live (removed or deleted)', 'No post link', 'Link is not a Reddit comment link', 'The comment is live, so it is not in a deleted-only report', 'Needs manual check: not proven deleted to a logged-out visitor, so it is not called deleted']) assert.ok(!R.retryable(r), r)
  assert.ok(R.isProxyError('net::ERR_SOCKS_CONNECTION_FAILED')); assert.ok(!R.isProxyError('Timeout 45000ms exceeded'))
})

test('a changed or undone link starts fresh: what was found for the old link does not count any more', () => {
  const now = Date.parse('2026-12-12T10:00:00Z'), t = (d) => now - d * 864e5, old = { t: t(9), s: 'removed', m: 'marked by hand: posted but deleted' }, T = (h) => R.truthOf(h, new Date(now - 36e5).toISOString(), now).s
  for (const m of ['link changed', 'link changed (share link)', 'link changed by the team member', 'undone by hand: back to not published', 'post is live again: back in the queue', 'post is live again: checking this comment', 'post undone: back in the queue']) {
    assert.notEqual(T([old, { t: t(8), s: 'checking', m }]), 'removed', m)
    assert.equal(T([old, { t: t(8), s: 'checking', m }, { t: t(1), s: 'live', m: 'page check: shown' }]), 'live', m)
  }
  assert.equal(T([old]), 'removed')
})
test('a comment under a removed post counts as deleted, as the app shows it', () => {
  const now = Date.parse('2026-12-12T10:00:00Z'), c = { t: now - 2 * 864e5, s: 'removed', m: 'comment irrelevant as post was removed' }
  assert.equal(R.truthOf([{ t: now - 9 * 864e5, s: 'live', m: 'page check: shown' }, c], null, now).s, 'removed')
})
