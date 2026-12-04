// Tests for the shared task reader (importer.js). Run: node --test dev/importer.test.mjs
// The AI answers are faked: no network, no cost.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const X = require('../importer.js')

const TH = 'https://www.reddit.com/r/tools/comments/abc123/best_cordless_drill/'
const TH2 = 'https://www.reddit.com/r/diy/comments/zz9x1/which_saw/'
const REPLY = 'https://www.reddit.com/r/tools/comments/abc123/best_cordless_drill/kx9z2p1/'

// ---------- splitting into AI parts ----------
test('long text: every part fits, nothing is lost, no task is cut', () => {
  let t = ''
  for (let i = 1; i <= 9; i++) t += `Task ${i}\nSubreddit: r/tools\nTitle: Question number ${i} about drills?\nBody: ${'This is the body of the post and it goes on for a while. '.repeat(6)}\nComment: First comment for task ${i}, nice and clear.\nComment: Second comment for task ${i} 🙂\n\n`
  const room = 1300, parts = X.split(t, room)
  assert.ok(parts.length > 1)
  parts.forEach((p) => assert.ok(p.length <= room, 'part too long: ' + p.length))
  assert.equal(X.nz(parts.join('\n')), X.nz(t), 'all words kept, in order')
  parts.forEach((p) => assert.match(p, /^Task \d+/, 'each part starts at a task'))
  for (let i = 1; i <= 9; i++) assert.equal(parts.filter((p) => p.includes('Second comment for task ' + i + ' ')).length + parts.filter((p) => p.includes('Second comment for task ' + i + ' 🙂')).length > 0, true)
  for (let i = 1; i <= 9; i++) { const has = parts.filter((p) => p.includes(`Task ${i}\n`)); assert.equal(has.length, 1); assert.ok(has[0].includes('Second comment for task ' + i), 'task ' + i + ' stays whole') }
})
test('a single huge block is cut at a sentence or line end, never mid-word', () => {
  const t = 'Body: ' + 'Sentence number one is here. '.repeat(120)
  const parts = X.split(t, 800)
  parts.forEach((p) => { assert.ok(p.length <= 800); assert.match(p.trim(), /[.!?]$|here$/) })
  assert.equal(X.nz(parts.join(' ')), X.nz(t))
})
test('prompt + part stays under the 2,000 character limit', () => {
  const ask = X.taskAsk({ brand: 'Acme Tools', others: ['Brightdesk', 'Another Co'], examples: ['"Rply:" means comment.'] })
  const room = X.MAXP - 10 - ask.length
  assert.ok(room >= 700, 'room for text: ' + room)
  const parts = X.split('x '.repeat(5000), room)
  parts.forEach((p) => assert.ok((ask + p).length <= X.MAXP))
})

// ---------- joining the parts back ----------
test('a post in part 1 keeps its comments from part 2', () => {
  const rows = [
    { k: 'post', task: '1', sub: 'tools', title: 'Best drill?', body: 'Which drill?', _part: 0 },
    { k: 'comment', body: 'Comment A', _part: 1 },
    { k: 'comment', body: 'Comment B', _part: 1 },
    { k: 'comment', link: TH, body: 'On a thread', task: '2', _part: 1 },
  ]
  const ts = X.fromAI(rows)
  assert.equal(ts.length, 2)
  assert.equal(ts[0].pieces.length, 3)
  assert.equal(ts[0].pieces[0].kind, 'post')
  assert.equal(ts[1].thread, TH.replace(/\/$/, ''))
})
test('comments "under post 2" go under post 2 even after other tasks', () => {
  const ts = X.fromAI([
    { k: 'post', task: 'Post 1', title: 'One', body: 'b1' },
    { k: 'post', task: 'Post 2', title: 'Two', body: 'b2' },
    { k: 'comment', link: TH, body: 'thread comment', task: '3' },
    { k: 'comment', under: 'post 2', body: 'under two' },
    { k: 'comment', under: 'One', body: 'under one by title' },
  ])
  assert.equal(ts.length, 3)
  assert.deepEqual(ts[1].pieces.map((p) => p.body), ['b2', 'under two'])
  assert.deepEqual(ts[0].pieces.map((p) => p.body), ['b1', 'under one by title'])
})
test('several comments on the same thread make one task; a reply keeps the parent comment link', () => {
  const ts = X.fromAI([{ k: 'comment', link: TH, body: 'c1' }, { k: 'comment', link: TH, body: 'c2' }, { k: 'reply', link: REPLY, body: 'answer' }])
  assert.equal(ts.length, 2)
  assert.equal(ts[0].pieces.length, 2)
  assert.equal(ts[1].reply, true)
  assert.equal(ts[1].thread, REPLY.replace(/\/$/, ''))
})

// ---------- checking the AI against the original ----------
test('exact text is kept from the original (line breaks, emojis, links)', () => {
  const src = 'Title: Need a drill 🔨\nBody: Line one\nline two with https://acme.example/x 👍\nComment: Love it!!'
  const ts = X.verify(X.fromAI([{ k: 'post', title: 'Need a drill', body: 'Line one line two with https://acme.example/x', }, { k: 'comment', body: 'Love it' }]), src)
  const [p, c] = ts[0].pieces
  assert.equal(p.ptitle, 'Need a drill 🔨')
  assert.equal(p.body, 'Line one\nline two with https://acme.example/x 👍')
  assert.equal(c.body, 'Love it!!')
  assert.ok(!ts[0].flags.some((f) => f.k === 'check'))
})
test('text the AI made up is marked "check this"', () => {
  const ts = X.verify(X.fromAI([{ k: 'comment', link: TH, body: 'A completely invented sentence that never appeared anywhere.' }]), 'Comment on ' + TH + '\nComment: Real words here.')
  assert.ok(ts[0].flags.some((f) => f.k === 'check'))
})
test('two comments the AI joined are split again', () => {
  const src = `Thread: ${TH}\nComment 1: The first comment is here.\nComment 2: And the second one is here.`
  const ts = X.verify(X.fromAI([{ k: 'comment', link: TH, body: 'The first comment is here.\nComment 2: And the second one is here.' }]), src)
  assert.deepEqual(ts[0].pieces.map((p) => p.body), ['The first comment is here.', 'And the second one is here.'])
})
test('one comment the AI cut in two is joined again', () => {
  const src = `Thread: ${TH}\nComment: I bought this last year. It still works great,\nand the battery lasts all day.`
  const ts = X.verify(X.fromAI([{ k: 'comment', link: TH, body: 'I bought this last year. It still works great,' }, { k: 'comment', link: TH, body: 'and the battery lasts all day.' }]), src)
  assert.equal(ts[0].pieces.length, 1)
  assert.equal(ts[0].pieces[0].body, 'I bought this last year. It still works great,\nand the battery lasts all day.')
})
test('the title is never left inside the body', () => {
  const src = 'Title: Best drill for a beginner?\nBody: Best drill for a beginner? I want something light.'
  const ts = X.vet(X.verify(X.fromAI([{ k: 'post', title: 'Best drill for a beginner?', body: 'Best drill for a beginner? I want something light.' }]), src))
  assert.equal(ts[0].pieces[0].body, 'I want something light.')
})
test('text no task uses is shown, so nothing pasted is lost', () => {
  const src = 'Title: A\nBody: short body here\n\nPlease also remember the client wants weekly reports sent every Monday morning.'
  const ts = X.fromAI([{ k: 'post', title: 'A', body: 'short body here' }])
  assert.equal(X.leftover(ts, src).length, 1)
})

// ---------- brand, duplicates, missing pieces ----------
test('a task naming another brand goes there; others stay', () => {
  const brands = [{ id: 'b1', name: 'Acme Tools' }, { id: 'b2', name: 'Brightdesk' }]
  const of = (n) => brands.find((b) => b.name.toLowerCase().replace(/\W/g, '') === n.toLowerCase().replace(/\W/g, '')) || null
  const ts = X.fromAI([{ k: 'post', title: 'a', body: 'x', task: '1' }, { k: 'post', title: 'b', body: 'y', task: '2', brand: 'BrightDesk' }, { k: 'post', title: 'c', body: 'z', task: '3', brand: 'Acme Tools' }])
  assert.equal(X.place(ts, of, 'b1'), 1)
  assert.deepEqual(ts.map((t) => t.bid || ''), ['', 'b2', ''])
})
test('duplicates: already in the app, and twice in the same list', () => {
  const have = [{ kind: 'comment', body: 'This exact comment was already given out last week.', thread: TH }]
  const ts = X.fromAI([
    { k: 'comment', link: TH, body: 'This exact comment was already given out last week.', task: '1' },
    { k: 'comment', link: TH2, body: 'Fresh comment number two goes here.', task: '2' },
    { k: 'comment', link: TH2, body: 'Fresh comment number two goes here.', task: '3' },
  ])
  assert.equal(X.dupes(ts, have), 2)
  assert.deepEqual(ts.map((t) => t.flags.some((f) => f.k === 'dup')), [true, false, true])
})
test('missing pieces are flagged: a comment with no thread, a post with no title', () => {
  const ts = X.vet([X.newTask({ pieces: [{ kind: 'comment', body: 'lonely', links: [] }] }), X.newTask({ pieces: [{ kind: 'post', ptitle: '', body: 'First line here.\nMore text.', links: [] }] })])
  assert.ok(ts[0].flags.some((f) => f.k === 'needlink'))
  assert.ok(X.blocking(ts[0]))
  assert.equal(ts[1].pieces[0].ptitle, 'First line here.')
  assert.ok(ts[1].flags.some((f) => f.k === 'notitle'))
})

// ---------- the free reading ----------
test('free reading: post + 3 comments under it, labels, deadline, note, brand', () => {
  const t = 'Task 1\nBrand: Brightdesk\nSubreddit: r/tools\nTitle: Best drill?\nBody: I need help.\nSecond line.\nDeadline: 2026-12-10\nNote: no prices\nComment 1 of 3 under post 1: First\nComment 2 of 3 under post 1: Second\nComment 3 of 3 under post 1: Third'
  const ts = X.vet(X.parseText(t))
  assert.equal(ts.length, 1)
  const x = ts[0]
  assert.equal(x.brandName, 'Brightdesk'); assert.equal(x.due, '2026-12-10'); assert.equal(x.note, 'no prices'); assert.equal(x.sub, 'tools')
  assert.deepEqual(x.pieces.map((p) => p.kind), ['post', 'comment', 'comment', 'comment'])
  assert.equal(x.pieces[0].body, 'I need help.\nSecond line.')
  assert.deepEqual(x.pieces.slice(1).map((p) => p.body), ['First', 'Second', 'Third'])
})
test('free reading: comments on someone else\'s thread, and a reply to a comment', () => {
  const ts = X.vet(X.parseText(`Thread: ${TH}\nComment 1: one\nComment 2: two\n\nTask 2\nReply to: ${REPLY}\nComment: my answer`))
  assert.equal(ts.length, 2)
  assert.equal(ts[0].pieces.length, 2)
  assert.equal(ts[1].reply, true)
})
test('free reading: WhatsApp time stamps are taken off', () => {
  const ts = X.parseText('[12/03/26, 09:14] Jane: Title: Fixing a squeaky door\n[12/03/26, 09:15] Jane: Body: How do I stop it?\n[12/03/26, 09:16] Jane: Subreddit: r/HomeImprovement')
  assert.equal(ts[0].pieces[0].ptitle, 'Fixing a squeaky door')
  assert.equal(ts[0].sub, 'HomeImprovement')
})
test('free reading: a learned label is used', () => {
  const ts = X.parseText(`Thread: ${TH}\nRply: answer one`, { label: (k) => (k === 'rply' ? 'comment' : '') })
  assert.equal(ts[0].pieces[0].body, 'answer one')
})

// ---------- spreadsheets and learning ----------
test('odd column names are understood; "Goes under: R1" puts the comment under that post', () => {
  const rows = [
    { Ref: 'R1', What: 'post', 'Where (sub)': 'r/tools', Headline: 'Drill?', Words: 'Body one is long enough to be read as text here.', 'Goes under': '', When: '2026-12-09' },
    { Ref: 'R2', What: 'comment', 'Where (sub)': 'r/tools', Headline: '', Words: 'Comment under R1 that is long enough.', 'Goes under': 'R1', When: '' },
    { Ref: 'R3', What: 'comment', 'Where (sub)': 'r/diy', Headline: '', Words: 'Comment on a thread that is long enough.', 'Goes under': TH2, When: '' },
  ]
  const heads = Object.keys(rows[0]), map = {}
  heads.forEach((h) => { map[h] = X.colGuess(h, rows.map((r) => r[h])).f })
  assert.equal(map.Headline, 'title'); assert.equal(map.Words, 'text'); assert.equal(map['Goes under'], 'thread'); assert.equal(map['Where (sub)'], 'sub'); assert.equal(map.Ref, 'task'); assert.equal(map.When, 'due'); assert.equal(map.What, 'type')
  const ts = X.vet(X.rowsToTasks(rows, map))
  assert.equal(ts.length, 2)
  assert.equal(ts[0].pieces.length, 2)
  assert.equal(ts[0].due, '2026-12-09')
  assert.equal(ts[1].thread, TH2.replace(/\/$/, ''))
})
test('learning: a column fixed once is read that way next time', () => {
  const learned = { stuff: 'comment' }
  assert.equal(X.colGuess('Stuff', ['x'], (k) => learned[k]).f, 'comment')
  assert.equal(X.colGuess('Stuff', ['x']).f, 'ignore')
})
test('learning: corrections become examples for the AI', () => {
  const ex = X.examples([{ kind: 'aiex', key: 'k', rule: { s: 'Great tip, thanks', k: 'comment' } }, { kind: 'label', key: 'rply', rule: { f: 'comment' } }, { kind: 'brandalias', key: 'bd', rule: { b: 'b2', name: 'BD' } }])
  assert.equal(ex.length, 3)
  const ask = X.taskAsk({ brand: 'Acme', examples: ex })
  assert.ok(ask.includes('Great tip, thanks') && ask.includes('rply'))
})

// ---------- AI answers that are messy ----------
test('the AI answer is read even with extra words or code fences', () => {
  assert.equal(X.parseJson('Sure! ```json\n[{"k":"post","title":"a"}]\n```').length, 1)
  assert.equal(X.parseJson('no json here'), null)
  assert.deepEqual(X.parseJson('[]'), [])
})
test('dates: words and numbers', () => {
  const today = '2026-12-04T10:00:00'
  assert.equal(X.parseDue('tomorrow', today), '2026-12-05')
  assert.equal(X.parseDue('Friday', today), '2026-12-11')
  assert.equal(X.parseDue('Dec 20', today), '2026-12-20')
  assert.equal(X.parseDue('5/1', today), '2027-01-05')
  assert.equal(X.parseDue('asap', today), '')
})

// ---------- the sample files (dev/import-samples), free reading ----------
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'import-samples')
const read = (f) => { const ts = X.vet(X.parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8'), { today: '2026-12-04' })); X.dupes(ts, []); return ts }
const shape = (ts) => ts.map((t) => X.kindOf(t) + ':' + t.pieces.length)
test('samples: post alone / post + 3 comments / comments on a thread / reply', () => {
  assert.deepEqual(shape(read('01-post-alone.txt')), ['post:1'])
  assert.deepEqual(shape(read('02-post-3-comments.txt')), ['post+:4'])
  const c = read('03-comments-other-thread.txt'); assert.deepEqual(shape(c), ['comment:2']); assert.match(c[0].thread, /abc123/)
  const r = read('04-reply-to-comment.txt'); assert.deepEqual(shape(r), ['reply:1']); assert.match(r[0].thread, /kx9z2p1$/)
  assert.equal(read('02-post-3-comments.txt')[0].pieces[1].body, 'Acme Tools has a solid 18V kit. 👍\nBattery life held up well for me over two years.')
})
test('samples: mixed brands, duplicates, WhatsApp, loose sentences', () => {
  const m = read('05-mixed-brands.txt'); assert.deepEqual(m.map((t) => t.brandName), ['', 'Brightdesk', '']); assert.match(m[2].thread, /def456/)
  const d = read('06-duplicates.txt'); assert.deepEqual(d.map((t) => t.flags.some((f) => f.k === 'dup')), [false, true])
  const w = read('07-whatsapp.txt'); assert.deepEqual(shape(w), ['post:1', 'comment:2']); assert.equal(w[1].pieces[1].body, 'A test sand in a closet tells you a lot.')
  assert.ok(w[0].pieces[0].body.startsWith('We have 1920s oak under the carpet. 🪵\nNot sure'))
  assert.deepEqual(shape(read('11-labels-loose.txt')), ['post:1', 'comment:1', 'post:1'])
})
