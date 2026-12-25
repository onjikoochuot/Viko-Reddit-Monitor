// 30,000 generated plans, wider than importer.fuzz.mjs: labels with and without a colon, no label at all, labels the reader has never seen,
// natural sentences with colons, dashes, lists, questions and the words "comment", "post", "task", "step" inside the text.
// Run: node --test dev/importer.fuzz2.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const X = createRequire(import.meta.url)('../importer.js')
let a = +(process.env.SEED || 20261226)
const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const pick = (x) => x[Math.floor(rnd() * x.length)], int = (p, q) => p + Math.floor(rnd() * (q - p + 1)), chance = (p) => rnd() < p
const SUBS = ['girlsgonewired', 'NYCbitcheswithtaste', 'delhi', 'UKJobs', 'mentors', 'biotech', 'NoStupidQuestions', 'findapath', 'askSingapore', 'cats', 'AskUK', 'r4r', 'Coffee', 'personalfinance', 'step1', 'post', 'Comments_1']
const ROLE = ['Senior software engineer', 'Mid-career professional', 'homeowner', 'Parent of two', 'first-time buyer', 'Retired teacher', 'Freelance designer', 'student in the UK', 'Nurse', 'Small-business owner', 'someone new to running', 'Engineering professional', "Dog owner who's moved twice", 'Ex-consultant (10 years)']
const DOING = [', looking for career direction', ' exploring a change', ' recovering from setbacks', ' with an unconventional work history', ' evaluating the cost', '', ' changing industries', ' considering a career pivot', ' on a tight budget', ', 35, based in Leeds', ' replying to OP', ' / casual tone', ' - friendly, short', ' & weekend cyclist']
const S1 = ['The part about {n} stood out', 'I was looking for something more practical than {n}', "Making a few mistakes with {n} doesn't mean you've ruined it", 'Ten years of {n} can make this feel bigger than it is', "For me, the value depends on {n}", 'I was skeptical about {n} too', 'We tried {n} first — it was fine, not great', 'Honestly: {n} matters less than people think', 'My 2 cents: start with {n}', "I'd ask about {n} before paying", 'Comment sections are full of {n}, but few people test it', 'Post something about {n} and you get ten opinions', 'Step one for us was {n}', 'Task lists helped me more than {n}', 'Reply rates went up once I fixed {n}', 'This is the answer: {n}', 'Is it worth doing {n} at all? Yes', 'From my experience, {n} takes about 3-4 weeks', 'It cost us £1,200.50 including {n}', "What worked (for us, anyway) was {n}", 'Two things: {n}, and patience', '10/10 would do {n} again', 'Your comment about {n} is spot on', 'Sample sizes matter when you compare {n}']
const N = ['being the only one on the team', 'general advice', 'the first quote', 'the layout', 'a messy CV', 'cold brew', 'target roles', 'the warranty', 'a second opinion', 'training twice a week', 'interview prep', 'the old boiler', 'sleep', "the coach's background", 'notes from r/AskUK', 'the 2019 model', 'pricing', 'a clear structure']
const S2 = [' and it made a difference', ' because the details add up', ', which surprised me', '', '', ' when I compared three options', ' rather than guessing', ' so I kept going', ', then I went back and checked', ' (still using it)']
const sent = () => pick(S1).replace('{n}', pick(N)) + pick(S2) + pick(['.', '.', '.', '.', '!', '?', '...'])
const para = () => Array.from({ length: int(2, 5) }, sent).join(pick([' ', ' ', '  ']))
const list = () => { const b = pick(['- ', '• ', '1']); return Array.from({ length: int(2, 4) }, (_, i) => (b === '1' ? (i + 1) + '. ' : b) + pick(N)).join('\n') }
const text = () => { const p = [para()]; if (chance(0.35)) p.push(para()); if (chance(0.12)) p.push(list()); if (chance(0.1)) p.push(para()); return p.join(chance(0.8) ? '\n\n' : '\n') }
const ADJ = ['Sample', 'Suggested', 'Draft', 'Example', 'Proposed', 'Recommended', 'Final', 'Your', 'Our', 'The', 'Ready-to-post', 'Suggested draft', 'The final'], NOUN = ['comment', 'reply', 'response', 'answer', 'comment text', 'comment draft', 'reply option', 'comment idea', 'comment to post']
const KNOWN = () => { const w = pick(ADJ) + ' ' + pick(NOUN); return chance(0.1) ? w.toUpperCase() : chance(0.2) ? w.toLowerCase() : w }
// never listed in the reader: only its safety net can get these right
const UNSEEN = ['Persona', 'Angle', 'Voice', 'Perspective', 'Speaking as', 'Character', 'What to say', 'Wording to go with', 'Go with', 'Our take', 'Contribution', 'Input', 'Blurb', 'Say something like', 'Write-up', 'Thoughts to share', 'Snippet']
const DASH = [' — ', ' – ', ' - ', '—', ' | ', ', ', ' / ']
let un = ''
function label(style) {
  const d = pick(ROLE) + pick(DOING)
  if (style === 'none') return ''
  if (style === 'unseen') return un + pick([' — ', ' – ', ' - ']) + d
  const w = KNOWN()
  let l = pick([() => w + pick(DASH) + d, () => w + pick(DASH) + d, () => w + ' (' + d + ')', () => w + ' ' + pick(['for', 'from', 'by', 'as', 'written by', 'aimed at']) + ' ' + d, () => w, () => w + ' ' + int(1, 3) + pick(DASH) + d, () => pick(['Make this comment', 'Post this comment', 'Leave this reply', 'Use this comment', 'Paste this comment', 'Comment', 'Reply'])])()
  if (style === 'colon') l += pick([':', ' :'])
  return l
}
const GO = ['Go to this post', 'Go to this thread', 'Post link', 'Thread', 'Link to the post', 'Link', 'Reddit post', 'Open this post', 'Comment on this post', 'URL', 'Post URL', 'Thread link', 'Target post', 'Reply to this post', 'Comment under this post', 'Original post', 'Visit this post', 'Where to comment']
const wrap = (l) => l && pick([(x) => x, (x) => x, (x) => x, (x) => '**' + x + '**', (x) => '### ' + x])(l)
export function gen() {
  un = pick(UNSEEN)
  const mixed = chance(0.25)
  const n = int(1, 10), tasks = [], out = [], kw = pick(['Task', 'Task', 'Task', 'TASK', 'task', 'Post', 'Item', 'Step']), sep = pick([' — ', ' – ', ' - ', ': ', '. ', ' ', ' | ', ') ']), form = pick(['r/', 'r/', '/r/', '(r/', 'next']), md = pick(['', '', '', '## ', '**']), style = pick(['bare', 'bare', 'bare', 'colon', 'colon', 'none', 'unseen']), nl = chance(0.12) ? '\r\n' : '\n'
  const linkForm = pick(['colon', 'colon', 'below', 'bare', 'nocolon']), of = chance(0.08) ? ' of ' + n : ''
  for (let i = 1; i <= n; i++) {
    const sub = pick(SUBS), id = Array.from({ length: 7 }, () => pick('abcdefghijklmnopqrstuvwxyz0123456789')).join(''), t = text(), go = pick(GO)
    const link = pick(['https://www.reddit.com', 'https://reddit.com', 'https://old.reddit.com', 'www.reddit.com']) + `/r/${sub}/comments/${id}/` + pick(['', '', 'some_title_here/', '?utm_source=share', 'a_title/?rdt=123'])
    const head = md + kw + ' ' + i + of + (form === 'next' ? '' : sep + form + sub + (form === '(r/' ? ')' : '')) + (md === '**' ? '**' : '') + (form === 'next' ? '\nr/' + sub : '')
    const lk = linkForm === 'colon' ? go + ': ' + link : linkForm === 'below' ? go + ':\n' + link : linkForm === 'nocolon' ? go + '\n' + link : link
    const lab = wrap(label(mixed && style !== 'unseen' ? pick(['bare', 'colon', 'none']) : style)), gap = () => '\n'.repeat(int(1, 2))
    out.push(head + gap() + lk + gap() + (lab ? lab + gap() : '') + t)
    tasks.push({ sub, id, t })
  }
  return { raw: out.join('\n'.repeat(int(1, 4))).replace(/\n/g, nl), tasks, style, linkForm }
}
const norm = (x) => String(x).replace(/\s+/g, ' ').trim()
export function check(g) {
  const r = X.parseText(g.raw, {})
  if (r.length !== g.tasks.length) return 'count ' + r.length + '/' + g.tasks.length
  for (let i = 0; i < r.length; i++) {
    const x = r[i], w = g.tasks[i]
    if (x.sub !== w.sub) return 'sub ' + x.sub
    if (!S(x.thread).includes('/comments/' + w.id)) return 'link'
    if (x.pieces.length !== 1 || x.pieces[0].kind !== 'comment') return 'pieces ' + x.pieces.map((p) => p.kind)
    if (norm(x.pieces[0].body) !== norm(w.t)) return 'text\n  got  ' + norm(x.pieces[0].body).slice(0, 160) + '\n  want ' + norm(w.t).slice(0, 160)
  }
  return ''
}
const S = (x) => String(x == null ? '' : x)
const COUNT = +(process.env.N || 30000)
test(COUNT + ' wide plans read word for word without AI', () => {
  const why = {}, seen = new Set(); let bad = 0, tasks = 0
  for (let k = 0; k < COUNT; k++) {
    const g = gen(), e = check(g); seen.add(g.raw); tasks += g.tasks.length
    if (e) { bad++; const key = g.style + '/' + g.linkForm + '/' + e.split('\n')[0].replace(/\d+/g, '#'); (why[key] = why[key] || { n: 0, ex: g.raw.slice(0, 500) + '\n=> ' + e }).n++ }
  }
  console.log(seen.size + ' different plans, ' + tasks + ' tasks, ' + bad + ' failed')
  const top = Object.entries(why).sort((p, q) => q[1].n - p[1].n)
  assert.equal(bad, 0, top.slice(0, 25).map(([k, v]) => v.n + ' ' + k).join('\n') + '\n\n' + top.slice(0, 5).map(([k, v]) => k + '\n' + v.ex).join('\n------\n'))
})
