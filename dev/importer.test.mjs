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

// ---------- new layouts: order columns, two sheets, numbered plans, WhatsApp, Word labels ----------
const csv = (txt) => { const rows = []; let row = [], cur = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = '' } else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = '' } else if (c !== '\r') cur += c } if (cur || row.length) { row.push(cur); rows.push(row) } const h = rows[0]; return rows.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))) }
const autoMap = (rows) => { const m = {}; Object.keys(rows[0]).forEach((h) => { m[h] = X.colGuess(h, rows.map((r) => r[h])).f }); return m }
const RCOM = 'https://www.reddit.com/r/pestcontrol/comments/q1w2e3/wasps_nest/k1a2b3c'

test('layout 1: Order ID / Type / Target / Comment to post gives one task per row', () => {
  const rows = csv(fs.readFileSync(path.join(SAMPLES, '12-order-columns.csv'), 'utf8'))
  const map = autoMap(rows)
  assert.equal(map['Order ID'], 'task'); assert.equal(map.Type, 'type'); assert.equal(map.Target, 'thread'); assert.equal(map['Comment to post'], 'comment')
  const ts = X.vet(X.rowsToTasks(rows, map))
  assert.equal(ts.length, 3)
  assert.deepEqual(ts.map((t) => t.code), ['ORD-1001', 'ORD-1002', 'ORD-1003'])
  assert.equal(ts[0].label, 'ORD-1001')
  assert.equal(X.kindOf(ts[0]), 'post'); assert.equal(ts[0].sub, 'pestcontrol'); assert.equal(ts[0].thread, '')
  assert.equal(ts[0].pieces[0].ptitle, 'Anyone dealt with ants in a kitchen?'); assert.equal(ts[0].pieces[0].body, 'Tried vinegar, no luck.')
  assert.equal(X.kindOf(ts[1]), 'comment'); assert.equal(ts[1].thread, TH.replace(/\/$/, '')); assert.equal(ts[1].sub, 'tools'); assert.equal(ts[1].pieces[0].body, 'Brushless is worth the extra money.')
  assert.equal(X.kindOf(ts[2]), 'reply'); assert.equal(ts[2].thread, REPLY.replace(/\/$/, ''))
})

test('layout 2: Posts + Comments sheets; reply keeps the parent comment link; seeding note is a note, not body', () => {
  const sheets = JSON.parse(fs.readFileSync(path.join(SAMPLES, '16-two-sheets.json'), 'utf8'))
  const ts = X.vet(X.sheetsToTasks(sheets))
  assert.equal(ts.length, 2)
  const [p, c] = ts
  assert.equal(X.kindOf(p), 'post'); assert.equal(p.sub, 'pestcontrol')
  assert.equal(p.pieces[0].ptitle, 'Wasps nest under the deck')
  assert.equal(p.pieces[0].body, 'Found a nest this morning. Should I spray it or call someone?')
  assert.match(p.note, /warm up the account first/i)
  assert.equal(X.kindOf(c), 'reply'); assert.equal(c.thread, RCOM); assert.equal(c.sub, 'pestcontrol')
  assert.equal(c.pieces[0].body, 'Call a pro, a nest that size is not a DIY job.')
  assert.equal(c.note, 'seed this after 2 hours')
  assert.ok(!/seed|Responding|Actual/i.test(c.pieces[0].body))
})

test('layout 3: numbered plan, STEP 2 comment goes under the post of item 1, instructions dropped', () => {
  const src = fs.readFileSync(path.join(SAMPLES, '13-plan-steps.txt'), 'utf8')
  const ts = X.vet(X.parseText(src))
  assert.equal(ts.length, 1)
  const t = ts[0]
  assert.equal(X.kindOf(t), 'post+'); assert.equal(t.code, 'Post17'); assert.equal(t.brandCode, 'AMPM'); assert.equal(t.sub, 'pestcontrol')
  assert.equal(t.pieces[0].ptitle, 'Ants keep coming back to my kitchen, what actually works?')
  assert.equal(t.pieces[0].body, 'We cleaned everything and they still return every week.\nAny advice that really worked for you?')
  assert.equal(t.pieces.length, 2)
  assert.equal(t.pieces[1].kind, 'comment'); assert.equal(t.pieces[1].code, 'C45'); assert.equal(t.pieces[1].brandCode, 'AMPM')
  assert.match(t.pieces[1].body, /^Bait stations worked for us\./)
  assert.ok(!/CAPTURE|URL/i.test(JSON.stringify(t.pieces)))
  assert.equal(X.confident(ts, src), true)
})

test('layout 3b: a plan comment can also point at a link, and brand codes from the page are known', () => {
  const src = `1. ZZ Post1 — STEP 1: NEW POST r/diy\nT: Hello\nB: A body that is long enough.\n2. ZZ Cm2 — STEP 2: COMMENT on ${TH}\nA comment elsewhere.`
  const ts = X.vet(X.parseText(src, { brands: [{ code: 'ZZ', name: 'Zed Co' }] }))
  assert.equal(ts.length, 2)
  assert.equal(ts[0].brandCode, 'ZZ'); assert.equal(ts[0].brandName, 'Zed Co'); assert.equal(ts[0].code, 'Post1')
  assert.equal(ts[1].thread, TH.replace(/\/$/, ''))
})

test('layout 4: WhatsApp prefixes are stripped, codes and notes read', () => {
  const ts = X.vet(X.parseText(fs.readFileSync(path.join(SAMPLES, '14-whatsapp-plan.txt'), 'utf8')))
  assert.equal(ts.length, 1)
  const t = ts[0]
  assert.equal(t.code, 'Post20'); assert.equal(t.brandCode, 'AMPM'); assert.equal(t.sub, 'pestcontrol')
  assert.equal(t.pieces[0].ptitle, 'Wasps nest under the deck')
  assert.equal(t.pieces[0].body, 'Found a nest this morning. Should I spray it or call someone?')
  assert.equal(t.note, 'warm up the account first')
  assert.ok(!/\[12\/10|Dana/.test(JSON.stringify(t)))
})

test('layout 5: Word-style labels (Post Title, Post Body, Responding to comment, Actual Comment) are removed', () => {
  const ts = X.vet(X.parseText(fs.readFileSync(path.join(SAMPLES, '15-word-labels.txt'), 'utf8')))
  assert.equal(ts.length, 2)
  const [r, p] = ts
  assert.equal(X.kindOf(r), 'reply'); assert.equal(r.thread, REPLY.replace(/\/$/, '')); assert.equal(r.code, 'Reply5'); assert.equal(r.brandCode, 'LS'); assert.equal(r.sub, 'tools')
  assert.equal(r.pieces[0].body, 'Great point, the battery platform decides everything.')
  assert.equal(r.note, 'Seed this after 2 hours.')
  assert.equal(X.kindOf(p), 'post'); assert.equal(p.brandCode, 'CC'); assert.equal(p.sub, 'paintinghelp')
  assert.equal(p.pieces[0].ptitle, 'Which paint finish for a kitchen?'); assert.equal(p.pieces[0].body, 'Matte or satin, what did you pick?')
})

test('label words are removed: T:, B:, Text:, Comment:, Actual Comment: (text and spreadsheet cells)', () => {
  const ts = X.vet(X.parseText(`Subreddit: r/diy\nT: A title here\nB: A body here\nThread: ${TH2}\nText: just a comment`))
  assert.equal(ts[0].pieces[0].ptitle, 'A title here'); assert.equal(ts[0].pieces[0].body, 'A body here')
  const c = X.vet(X.parseText(`Thread: ${TH2}\nText: just a comment`))
  assert.equal(c[0].pieces[0].body, 'just a comment')
  assert.equal(X.stripLead('Actual Comment: Comment: hello'), 'hello')
  const rows = [{ Type: 'comment', Target: TH2, Text: 'Comment: stripped cell text.' }]
  assert.equal(X.rowsToTasks(rows, { Type: 'type', Target: 'thread', Text: 'text' })[0].pieces[0].body, 'stripped cell text.')
})

test('notes: seeding and warm-up sentences go to note, normal text stays', () => {
  const r = X.pullNotes('Great tip, thanks for sharing. Seed this after 2 hours. I will try it.')
  assert.equal(r.text, 'Great tip, thanks for sharing. I will try it.'); assert.equal(r.note, 'Seed this after 2 hours.')
  assert.equal(X.pullNotes('I seed my lawn every autumn.').note, '')
  const ts = X.parseText(`Thread: ${TH}\nComment: Nice drill.\nWarm up the account first`)
  assert.equal(ts[0].pieces[0].body, 'Nice drill.'); assert.equal(ts[0].note, 'Warm up the account first')
})

test('codes: brand codes AMPM LS CC CA AS VL GT and codes from the page', () => {
  for (const b of ['AMPM', 'LS', 'CC', 'CA', 'AS', 'VL', 'GT']) { const t = X.applyCode(X.newTask(), b + ' Post9'); assert.equal(t.brandCode, b); assert.equal(t.code, 'Post9') }
  const t = X.applyCode(X.newTask(), 'QQ-7', { brands: [{ code: 'qq', name: 'Quill' }] })
  assert.equal(t.brandCode, 'QQ'); assert.equal(t.code, '7'); assert.equal(t.brandName, 'Quill')
  assert.equal(X.applyCode(X.newTask(), 'ASAP thing').brandCode, undefined)
})

// ---------- learning ----------
test('learnFix: re-mapped column, brand alias, label word to strip, kind change', () => {
  const before = X.newTask({ brandName: 'BD', colmap: { Words: 'ignore' }, pieces: [{ kind: 'post', ptitle: 'Hello', body: 'Msg: this is the real text', links: [] }, { kind: 'post', ptitle: '', body: 'Great tip, thanks a lot', links: [] }] })
  const after = X.newTask({ brandName: 'Brightdesk', bid: 'b2', colmap: { Words: 'text' }, pieces: [{ kind: 'post', ptitle: 'Hello', body: 'this is the real text', links: [] }, { kind: 'comment', body: 'Great tip, thanks a lot', links: [] }] })
  const r = X.learnFix(before, after)
  assert.deepEqual(r.find((x) => x.kind === 'col'), { kind: 'col', key: 'words', rule: { f: 'text' } })
  assert.deepEqual(r.find((x) => x.kind === 'brandalias'), { kind: 'brandalias', key: 'bd', rule: { b: 'b2', name: 'BD' } })
  assert.deepEqual(r.find((x) => x.kind === 'label'), { kind: 'label', key: 'msg', rule: { f: 'strip' } })
  assert.deepEqual(r.find((x) => x.kind === 'aiex').rule, { s: 'Great tip, thanks a lot', k: 'comment' })
  assert.deepEqual(X.learnFix(before, before), [])
  // built-in labels are never turned into 'strip' rules
  assert.equal(X.learnFix(X.newTask({ pieces: [{ kind: 'post', body: 'Title: abc def ghi', links: [] }] }), X.newTask({ pieces: [{ kind: 'post', body: 'abc def ghi', links: [] }] })).length, 0)
})
test('learned label rule "strip" is used by the text and the sheet reader', () => {
  const learned = (k) => (k === 'msg' ? 'strip' : '')
  const ts = X.parseText(`Thread: ${TH}\nComment: first line\nMsg: second line`, { label: learned })
  assert.equal(ts[0].pieces.length, 1); assert.equal(ts[0].pieces[0].body, 'first line\nsecond line')
  const t2 = X.parseText(`Thread: ${TH}\nMsg: only this`, { label: learned })
  assert.equal(t2[0].pieces[0].body, 'only this')
  const rows = [{ Type: 'comment', Target: TH2, Words: 'Msg: cell text' }]
  assert.equal(X.rowsToTasks(rows, { Type: 'type', Target: 'thread', Words: 'text' }, { label: learned })[0].pieces[0].body, 'cell text')
})
test('learned rules from learnFix flow into the AI examples', () => {
  const ex = X.examples(X.learnFix(X.newTask({ pieces: [{ kind: 'post', body: 'Great tip, thanks', links: [] }] }), X.newTask({ pieces: [{ kind: 'comment', body: 'Great tip, thanks', links: [] }] })))
  assert.equal(ex.length, 1); assert.match(ex[0], /Great tip, thanks/)
})

// ---------- examples for the AI, and confidence ----------
test('pastExamples: one per kind, short, under 1200 characters', () => {
  const long = 'word '.repeat(400)
  const tasks = [
    X.newTask({ sub: 'tools', code: 'P1', pieces: [{ kind: 'post', ptitle: 'Best drill?', body: long, links: [] }] }),
    X.newTask({ sub: 'diy', pieces: [{ kind: 'post', ptitle: 'Which saw?', body: 'Short body about saws and blades.', links: [] }] }),
    X.newTask({ sub: 'x', thread: TH, pieces: [{ kind: 'comment', body: 'Brushless is worth it.', links: [] }] }),
    X.newTask({ sub: 'x', thread: REPLY, reply: true, pieces: [{ kind: 'comment', body: 'Agreed on the battery.', links: [] }] }),
    X.newTask({ sub: 'HomeImprovement', pieces: [{ kind: 'post', ptitle: 'Floors', body: long, links: [] }, { kind: 'comment', body: 'Test sand a corner first.', links: [] }] }),
  ]
  const out = X.pastExamples(tasks, 4)
  const lines = out.split('\n')
  assert.equal(lines.length, 4); assert.ok(out.length <= 1200)
  assert.match(lines[0], /new post\)/); assert.match(lines[0], /Short body about saws/)
  assert.match(lines[1], /comment on a thread/); assert.match(lines[2], /reply to a comment/); assert.match(lines[3], /with comments/)
  assert.match(lines[3], /Test sand a corner first/)
  assert.equal(X.pastExamples(tasks, 2).split('\n').length, 2)
  assert.equal(X.pastExamples([], 4), '')
  // flat rows (kind, sub, thread, title, body, code) work too
  assert.match(X.pastExamples([{ kind: 'reply', thread: REPLY, body: 'Thanks!', code: 'R9' }], 3), /reply to a comment.*R9/)
})
test('confident: good reading needs no AI; guesses, gaps and leftovers do', () => {
  const good = 'Thread: ' + TH + '\nComment: A real comment here.'
  assert.equal(X.confident(X.vet(X.parseText(good)), good), true)
  const loose = fs.readFileSync(path.join(SAMPLES, '11-labels-loose.txt'), 'utf8')
  assert.equal(X.confident(X.vet(X.parseText(loose)), loose), false, 'unlabeled paragraphs are only guesses')
  const nolink = 'Comment: lonely comment with no thread'
  assert.equal(X.confident(X.vet(X.parseText(nolink)), nolink), false)
  const extra = 'Title: A\nBody: short body here\n\nPlease also remember the client wants weekly reports sent every Monday morning.'
  assert.equal(X.confident(X.vet(X.fromAI([{ k: 'post', title: 'A', body: 'short body here' }])), extra), false, 'text nobody used')
  assert.equal(X.confident([], ''), false)
  assert.equal(X.confident([X.newTask({ pieces: [{ kind: 'post', ptitle: '', body: '', links: [] }] })]), false)
})

// ---------- plan wordings that must read without any AI: "Go to this post: <link>" + "Make this comment: <text>" and many more ----------
{
  const U='https://www.reddit.com/r/Spain/comments/1abc23/best_school/', C='Compare class sizes and hours first.';
const sc={
 'go-to + make this comment (pasted format)':`Task 1:\nGo to this post: ${U}\nMake this comment:\n${C}\n`,
 'visit + write':`Task 1:\nVisit this thread: ${U}\nWrite this comment: ${C}`,
 'open + reply with':`1. Open: ${U}\n   Reply with: ${C}`,
 'post link + comment to post':`Post link: ${U}\nComment to post: ${C}`,
 'bold labels':`**Go to:** ${U}\n**Comment:** ${C}`,
 'bullets':`- Go to the post: ${U}\n- Say this: ${C}`,
 'quoted comment':`Task 1\nGo to this post: ${U}\nPost this comment: "${C}"`,
 'curly quoted':`Task 1\nGo to this post: ${U}\nPost this comment: “${C}”`,
 'copy and paste':`Task 1:\nGo to: ${U}\nCopy and paste this comment:\n${C}\nSecond line.`,
 'one line':`Go to this post: ${U} Make this comment: ${C}`,
 'step words':`Step 1: Go to this post: ${U}\nStep 2: Make this comment:\n${C}`,
 'link bare then text':`Task 1:\nGo to this post:\n${U}\nMake this comment:\n${C}`,
 'comment under':`Comment under this post: ${U}\nText to post: ${C}`,
 'your comment':`Task 1\nThread: ${U}\nYour comment: ${C}`,
 'suggested comment':`Task 1\nPost: ${U}\nSuggested comment: ${C}`,
 'leave a comment':`Task 1\nLink: ${U}\nLeave this comment: ${C}`,
 'two tasks no numbers':`Go to this post: ${U}\nMake this comment: ${C}\n\nGo to this post: ${U}x/\nMake this comment: Another one here.`,
 'reply with quotes + header':`Task 3:\nGo to this post: ${U}\nReply with the following:\n${C}`,
 'whatsapp':`[12/20/26, 10:01 AM] Elvis: Task 1:\n[12/20/26, 10:01 AM] Elvis: Go to this post: ${U}\n[12/20/26, 10:01 AM] Elvis: Make this comment: ${C}`,
 'new post task':`Task 1:\nWrite this post in r/Spain:\nTitle: Best school?\nBody: Looking for tips.`,
};

  const okOne = (r) => r.length === 1 && r[0].thread && r[0].thread.includes('1abc23') && r[0].pieces.length === 1 && r[0].pieces[0].kind === 'comment' && r[0].pieces[0].body.startsWith('Compare') && !/["“”]/.test(r[0].pieces[0].body)
  for (const k of Object.keys(sc)) {
    test('plan wording reads without AI: ' + k, () => {
      const r = IMPX.parseText(sc[k], {})
      if (k === 'two tasks no numbers') assert.ok(r.length === 2 && r.every((x) => x.thread && x.pieces[0] && x.pieces[0].body))
      else if (k === 'new post task') assert.ok(r.length === 1 && r[0].pieces[0].kind === 'post' && r[0].pieces[0].ptitle && r[0].sub === 'Spain')
      else assert.ok(okOne(r), JSON.stringify(r))
    })
  }
}

// ---------- "Task 1 — r/sub / Go to this post: / Sample comment — who it is for:" (pasted 25 Dec) ----------
test('Task N — r/sub, Go to this post, Sample comment — description', async () => {
  const fs = await import('node:fs')
  const raw = fs.readFileSync(new URL('./import-samples/18-task-dash-sample-comment.txt', import.meta.url), 'utf8')
  const r = X.parseText(raw, {})
  assert.equal(r.length, 3)
  assert.deepEqual(r.map((x) => x.sub), ['centuryhomes', 'HomeMaintenance', 'airconUK'])
  r.forEach((x) => { assert.ok(x.thread.includes('/comments/')); assert.equal(x.pieces.length, 1); assert.equal(x.pieces[0].kind, 'comment'); assert.ok(x.pieces[0].body.startsWith('We ') || x.pieces[0].body.startsWith('I ')); assert.equal(x.flags.length, 0) })
})

test('Sample comment — description with NO colon, text on the next line', async () => {
  const fs = await import('node:fs')
  const r = X.parseText(fs.readFileSync(new URL('./import-samples/19-label-without-colon.txt', import.meta.url), 'utf8'), {})
  assert.deepEqual(r.map((x) => x.sub), ['girlsgonewired', 'UKJobs', 'findapath'])
  assert.deepEqual(r.map((x) => x.pieces.length), [1, 1, 1])
  assert.ok(r[0].pieces[0].body.startsWith('The part about') && r[1].pieces[0].body.startsWith('A messy page') && r[2].pieces[0].body.startsWith('It is easier'))
})
test('sentences that look like labels stay in the comment', () => {
  const r = X.parseText('Task 1 — r/cats\nLink: https://www.reddit.com/r/cats/comments/1abcde2/\nThis is the answer: more sleep. Two things: food, and patience.', {})
  assert.equal(r[0].pieces.length, 1); assert.equal(r[0].pieces[0].body, 'This is the answer: more sleep. Two things: food, and patience.')
})

test('a tool report copied from a PDF: reasons, page footers and the account tip stay out of the comments', () => {
  const U = (id) => `https://www.reddit.com/r/Coffee/comments/${id}/a_made_up_question/`
  const raw = `WEEKLY PLAN
Reddit Leads Report
3 leads waiting
Exported
January 4, 2027 at 09:15 AM
1. [Question] Which grinder should a complete beginner buy for a small kitchen with very
little space?
Generated Jan 3, 2027
Why this lead: The poster names a budget and has two answers so far, so there is ro
Subreddit: r/Coffee
Thread:
${U('1zza001')}
Why this thread
The poster names a budget and has two answers so far, so there is room for a full reply that
compares two sizes.
Suggested reply
Post from an account with some karma, it names the shop once.
I work at Fernhill, so I see this question a lot. For a small kitchen, measure the shelf first and
then look at the height of the grinder, because that is the number people forget. A hand grinder is
fine for one cup a day.
2. [Help] My coffee tastes sour Generated Jan 2, 2027
Why this lead: Clear problem, simple answer.
Subreddit: r/Coffee
Thread: ${U('1zza002')}
Why this thread
Clear problem, simple answer.
Suggested reply
Post from an account with some karma, it names the shop once.
01/04/27, 9:15 AM Weekly Plan - Reddit Leads
https://admin.example.com/app/leads 1/2
I work at Fernhill. Sour usually means the water did not pull enough out of the coffee, so grind a
little finer and
keep everything else the same.
3. [Gift] Generated Jan 1, 2027
Why this lead: Gift question with a date.
Subreddit: r/Coffee Thread: ${U('1zza003')}
Why this thread
Gift question with a date.
Suggested reply
Post from an account with some karma, it names the shop once.
I work at Fernhill. Ask which brewer they own before you buy beans, since the grind has to match it.
Generated by Example Leads
01/04/27, 9:15 AM Weekly Plan - Reddit Leads
https://admin.example.com/app/leads 2/2`
  const r = X.vet(X.parseText(raw, {}))
  assert.equal(r.length, 3); assert.ok(X.confident(r, raw))
  r.forEach((t, i) => {
    assert.equal(t.label, 'Task ' + (i + 1)); assert.equal(t.sub, 'Coffee'); assert.equal(t.thread, X.normLink(U('1zza00' + (i + 1)))); assert.equal(t.pieces.length, 1); assert.equal(t.due, '')
    const b = t.pieces[0].body; assert.match(b, /^I work at Fernhill/); assert.match(b, /[.]$/); assert.ok(!/\n|karma|Why this|admin|Weekly Plan/.test(b), b); assert.match(t.note, /Why this post: /)
  })
  assert.match(r[0].note, /with very little space\?/)
})

// ---------- posts to make, under a subreddit heading ----------
const PTS = (t) => X.vet(X.parseText(t)).map((x) => [x.num, x.sub, (x.pieces.find((p) => p.kind === 'post') || {}).ptitle || '', x.pieces.map((p) => p.body)])
test('"1. r/name" headings with small labels: every post and comment is its own, blank line or not', () => {
  const t = '1. r/tea\ntitle: do kettles get slower?\nbody: mine takes ages. is it the limescale?\ncomment:\nlimescale, most likely. try vinegar.\n\n\n2. r/dogs\ntitle: how long do you walk?\nbody: mine is never tired?\ncomment:\nan hour here.\n3. r/diy\ntitle: which paint?\nbody:\nbathroom wall.\nit gets wet every day.\ncomment:\na mould-proof one. ask in the shop.'
  assert.deepEqual(PTS(t), [['1', 'tea', 'do kettles get slower?', ['mine takes ages. is it the limescale?', 'limescale, most likely. try vinegar.']], ['2', 'dogs', 'how long do you walk?', ['mine is never tired?', 'an hour here.']], ['3', 'diy', 'which paint?', ['bathroom wall.\nit gets wet every day.', 'a mould-proof one. ask in the shop.']]])
  assert.equal(X.confident(X.vet(X.parseText(t)), t), true); assert.equal(X.leftover(X.parseText(t), t).length, 0)
})
test('posts and comments on existing threads in one list; a list of comments; a chat message; no labels', () => {
  const th = 'https://www.reddit.com/r/dogs/comments/1abcd2/walks/'
  const m = X.parseText('1. r/tea\ntitle: best kettle?\nbody: mine broke.\ncomment: steel\n2. r/dogs\n' + th + '\ncomment: an hour a day is fine')
  assert.equal(m.length, 2); assert.equal(m[1].thread, 'https://www.reddit.com/r/dogs/comments/1abcd2/walks'); assert.deepEqual(m[1].pieces.map((p) => p.body), ['an hour a day is fine'])
  assert.deepEqual(PTS('r/tea\nTitle: best kettle?\nBody: mine broke.\nComments:\n1. steel lasts\n2. glass looks nice')[0][3], ['mine broke.', 'steel lasts', 'glass looks nice'])
  assert.equal(PTS('[28/12/2026, 03:10] Sam: 1. r/tea\ntitle: best kettle?\nbody: mine broke\ncomment: steel\n2. r/dogs\ntitle: walks?\nbody: how long\ncomment: one hour').length, 2)
  const g = X.parseText('1. r/tea\nbest kettle?\nmine broke.\n\n2. r/dogs\nhow long do you walk?\nmine is 4.'); assert.deepEqual(g.map((x) => [x.sub, x.pieces[0].ptitle, x.guess]), [['tea', 'best kettle?', true], ['dogs', 'how long do you walk?', true]])
  assert.equal(X.confident([{ pieces: [{ kind: 'post', ptitle: 'a', body: 'b' }, { kind: 'comment', body: 'words here.\n\n2. r/dogs' }] }]), false) // two tasks joined: never called sure
})

// ---------- replies to one person ----------
const rto = (s) => X.attachReply(X.parseText(s), s).map((t) => [t.replyTo, t.reply, t.pieces.map((p) => p.body)])
const PL = 'https://www.reddit.com/r/diy/comments/1aa6bb6/'
test('"Reply to u/Name (tags u/Other):" is a reply to that person, the quote mark comes off, the tags stay in the text', () => {
  assert.deepEqual(rto(`Task 1\nLink: ${PL}\nReply to u/Blue_Planter (tags u/QuietOak9):\n> u/Blue_Planter is right, and u/QuietOak9 too.\nTask 2\nLink: https://www.reddit.com/r/tools/comments/zz9/\nReply to u/Fern-473:\n> good point about the trail.`),
    [['Blue_Planter', true, ['u/Blue_Planter is right, and u/QuietOak9 too.']], ['Fern-473', true, ['good point about the trail.']]])
})
test('two people on one post are two tasks; a plain comment stays plain; words inside a comment do not count', () => {
  assert.deepEqual(rto(`Task 1\nLink: ${PL}\nReply to u/Anna_1:\n> first answer for anna\nReply to u/Ben-22:\n> second answer for ben`).map((x) => [x[0], x[2]]), [['Anna_1', ['first answer for anna']], ['Ben-22', ['second answer for ben']]])
  assert.deepEqual(rto(`Task 1\nReply to: u/Anna_1\nLink: ${PL}\nComment: my answer text is here\n\nTask 2\nLink: ${PL}\nComment: a normal comment here`).map((x) => x[0]), ['Anna_1', ''])
  assert.deepEqual(rto(`Task 1\nLink: ${PL}\nComment: I would reply to u/Anna_1 but no time`).map((x) => [x[0], x[1]]), [['', false]])
})
test('a sheet with a "Reply to" column of names', () => {
  const rows = [{ Link: PL, 'Reply to': 'u/Anna_1', Comment: 'sheet answer number one here' }, { Link: PL, 'Reply to': '', Comment: 'sheet plain comment here' }], map = {}
  Object.keys(rows[0]).forEach((h) => { map[h] = X.colGuess(h, rows.map((r) => r[h])).f })
  assert.deepEqual(X.rowsToTasks(rows, map, {}).map((t) => [t.replyTo, t.reply, t.pieces.length]), [['Anna_1', true, 1], ['', false, 1]])
})
