// Posts to make, written the way people really paste them: a subreddit heading, a title, a body and comments.
// Thousands of made-up layouts: headings, labels, spelling, order, spacing, missing labels, several comments, lists inside comments.
// Run: node --test dev/importer.posts.mjs      ROUNDS=60000 for a longer run, SEED=5, SHOW=1 prints the first failures
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const X = createRequire(import.meta.url)('../importer.js')
let a = +(process.env.SEED || 11)
const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const pick = (x) => x[Math.floor(rnd() * x.length)], int = (p, q) => p + Math.floor(rnd() * (q - p + 1)), chance = (p) => rnd() < p
const SUBS = ['Coffee', 'AskUK', 'home_improvement', 'dogs', 'running', 'tea', 'SaaS', 'BuyItForLife', 'r4r', 'personalfinance', 'cats_', 'teaching', '30PlusSkinCare', 'title', 'post', 'camping', 'DIY', 'gardening']
const TP = ['a kettle that lasts', 'learning the guitar at 50', 'a small garden', 'cheap running shoes', 'moving with two cats', 'a noisy fridge', 'first-time camping', 'old bikes', 'meal prep', 'a budget desk', 'night shifts', 'sourdough']
const TT = [(t) => `what do you wish you knew about ${t}?`, (t) => `anyone else tired of ${t}?`, (t) => `${t}: is it worth it?`, (t) => `how do you deal with ${t}`, (t) => `is ${t} actually worth the extra money?`, (t) => `3 things i learned from ${t}`, (t) => `honest question about ${t} (uk)`, (t) => `"${t}" - what does that even mean?`]
const S1 = ['been looking into {t} for a while', "i'm curious how consistent people find {t}", 'not talking about broken ones necessarily', 'what matters most after a few months of {t}', "for me {t} is mostly about habit", 'the number on the box is an estimate, not a promise', 'i asked in r/AskUK and got mixed answers', 'my post about {t} got no replies', 'a comment on the shop page said the same', 'the title of the guide was misleading', 'step 2 took the longest', "one thing i've learned: go slow", 'check the seals and clean it now and then', 'saves a lot of frustration', "we tried 3 options, 2 broke", 'the body of the thing is steel, the lid is not', 'cheap isn\'t a bargain if nobody fixes it', 'read the reviews first, especially the bad ones', 'price range: 20 to 40', 'r/Coffee has a good guide for {t}']
const sent = (t) => pick(S1).replace('{t}', t) + pick(['.', '.', '.', '?', '!', '...', ' 🙂', '.']), para = (t) => Array.from({ length: int(2, 4) }, () => sent(t)).join(' ')
const list = (t) => { const k = pick(['- ', '• ', 'n', 'sub']); return Array.from({ length: int(2, 3) }, (_, i) => (k === 'n' ? i + 1 + '. ' : k === 'sub' ? i + 1 + '. r/' + pick(SUBS.slice(0, 5)) : k) + (k === 'sub' ? '' : pick(['start small', 'keep the receipt', 'ask twice', 'write it down']))).join('\n') }
const text = (t, l) => { const p = [para(t)]; if (chance(0.3)) p.push(para(t)); if (l && chance(0.1)) { p.push(list(t)); p.push(para(t)) } return p.join(chance(0.75) ? '\n\n' : '\n') }
const HEAD = [(n, s) => `${n}. r/${s}`, (n, s) => `${n}. r/${s}`, (n, s) => `${n}) r/${s}`, (n, s) => `(${n}) r/${s}`, (n, s) => `[${n}] r/${s}`, (n, s) => `${n} - r/${s}`, (n, s) => `${n}: r/${s}`, (n, s) => `${n} r/${s}`, (n, s) => `#${n} r/${s}`, (n, s) => `r/${s}`, (n, s) => `r/${s}:`, (n, s) => `/r/${s}`, (n, s) => `R/${s}`, (n, s) => `r/ ${s}`, (n, s) => `**${n}. r/${s}**`, (n, s) => `### ${n}. r/${s}`, (n, s) => `## r/${s}`, (n, s) => `Post ${n}: r/${s}`, (n, s) => `Post ${n} (r/${s})`, (n, s) => `post ${n} - r/${s}`, (n, s) => `Post ${n}\nr/${s}`, (n, s) => `Task ${n} — r/${s}`, (n, s) => `Subreddit: r/${s}`, (n, s) => `subreddit: ${s}`, (n, s) => `Sub: r/${s}`, (n, s) => `Subreddit ${n}: r/${s}`, (n, s) => `${n}. Subreddit: r/${s}`, (n, s) => `Community - r/${s}`, (n, s) => `For r/${s}:`, (n, s) => `Post in r/${s}`, (n, s) => `${n}. For r/${s}`, (n, s) => `--- r/${s} ---`, (n, s) => `=== ${n}. r/${s} ===`, (n, s) => `📌 r/${s}`, (n, s) => `${n}\uFE0F\u20E3 r/${s}`, (n, s) => `• r/${s}`, (n, s) => `${String.fromCharCode(64 + n)}. r/${s}`, (n, s) => `${n}. r/${s} (medium)`, (n, s) => `${n}. r/${s} - draft`, (n, s) => `https://www.reddit.com/r/${s}/`, (n, s) => `${n}. https://reddit.com/r/${s}`, (n, s) => `Idea ${n} | r/${s}`, (n, s) => `Post ${n} of 9: r/${s}`, (n, s) => `Where to post: r/${s}`]
const TL = ['title', 'Title', 'TITLE', 'Post title', 'Headline', 'tittle', 'Titel', 'subject', 'Heading'], BL = ['body', 'Body', 'BODY', 'Post body', 'Text', 'Post text', 'Content', 'boddy', 'Description', 'Post'], CL = ['comment', 'Comment', 'COMMENT', 'Comments', 'First comment', 'Our comment', 'coment', 'commnet', 'Reply', 'Seed comment', 'Brand comment', 'Suggested comment', 'comment (brand)']
const STRONG = { T: ['title', 'Title', 'TITLE', 'Post title', 'Headline'], B: ['body', 'Body', 'BODY', 'Post body', 'Post text'], C: ['comment', 'Comment', 'COMMENT', 'First comment', 'Our comment', 'Reply'] }
export function gen() {
  const N = int(1, 9), head = chance(0.08) ? null : pick(HEAD), sep = pick(['colon', 'colon', 'colon', 'colon', 'spacecolon', 'dash', 'bare', 'bold']), short = chance(0.03), S = sep === 'dash' || sep === 'bare', L = short ? ['T', 'B', 'C'] : [pick(S ? STRONG.T : TL), pick(S ? STRONG.B : BL), pick(S ? STRONG.C : CL)]
  const noT = head && !short && chance(0.07), noB = !short && chance(0.08), below = [chance(0.25), chance(0.35), chance(0.6)], gap = () => pick(['\n', '\n', '\n\n']), end = pick([['\n'], ['\n\n'], ['\n\n\n'], ['\n', '\n\n', '\n\n\n'], ['\n\n---\n\n'], ['\n\n\n\n']]), order = head && !noT && !noB && chance(0.06) ? 'TBCH' : 'HTBC', quote = chance(0.03), one = !short && !noT && !noB && sep === 'colon' && chance(0.04), nc = pick([1, 1, 1, 0, 2, 3]), used = []
  if ((!head && N < 2) || (order === 'TBCH' && N < 2)) return null
  const lab = (l, v, bl, k) => { const b = sep === 'bold' ? '**' : ''; return sep === 'bare' ? l + '\n' + v : sep === 'dash' ? l + pick([' - ', ' – ', ' — ']) + v : b + l + (sep === 'spacecolon' ? ' :' : ':') + b + (bl ? '\n' : pick([' ', ' ', ''])) + v }
  const want = [], out = []
  for (let n = 1; n <= N; n++) {
    const t = pick(TP), sub = pick(SUBS), title = pick(TT)(t), flat = (x) => x.replace(/\s*\n+\s*/g, ' '), body = one ? flat(para(t)) : text(t), cs = Array.from({ length: nc }, () => (one ? flat(para(t)) : text(t, 1)))
    if (/r\/\s/.test(head ? head(n, sub) : '') && 0) return null
    const T = noT ? title : lab(L[0], title, below[0]), B = noB ? body : lab(L[1], body, below[1]), C = cs.map((c, i) => lab(L[2] + (nc > 1 && !/\)/.test(L[2]) ? ' ' + (i + 1) : ''), c, below[2]))
    if (noT && nc === 0 && noB) return null
    const H = head ? head(n, sub) : ''
    if (one) out.push([H, L[0] + ': ' + title + ' ' + L[1].replace(/^(?!body$|text$).*/i, 'Body') + ': ' + body + (nc ? ' ' : '') + cs.map((c, i) => 'Comment' + (nc > 1 ? ' ' + (i + 1) : '') + ': ' + c).join(' ')].filter(Boolean).join('\n'))
    else if (order === 'TBCH') out.push([T, B, H, ...C].join('\n'))
    else out.push([H, T, B, ...C].filter(Boolean).reduce((p, x, i) => p + (i ? (noB && i === (H ? 2 : 1) ? '\n\n' : noT && i === 2 ? '\n\n' : gap()) : '') + x, ''))
    want.push({ sub: head ? sub : '', title, body, cs })
  }
  let s = out.reduce((p, x) => p + (p ? pick(end) : '') + x, '')
  if (chance(0.1)) s = pick(['Here are the posts for this week.\n\n', 'Hi, please post these:\n\n', 'WEEK 2 PLAN\n\n']) + s
  if (quote) s = s.split('\n').map((l) => '> ' + l).join('\n'); if (chance(0.1)) s = s.replace(/\n/g, '\r\n'); if (chance(0.05)) s = s.replace(/: /g, ':\u00a0')
  return { s, want, key: [head ? HEAD.indexOf(head) : 'none', sep, noT ? 'noTitleLabel' : '', noB ? 'noBodyLabel' : '', order, one ? 'oneLine' : '', quote ? 'quote' : '', L.join('/')].join(' ') }
}
const nz = (x) => String(x || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
export const check = (g) => {
  const got = X.parseText(g.s, {}); if (got.length !== g.want.length) return 'found ' + got.length + ' of ' + g.want.length
  for (let i = 0; i < got.length; i++) { const t = got[i], w = g.want[i], po = t.pieces.find((p) => p.kind === 'post') || {}, cs = t.pieces.filter((p) => p.kind === 'comment')
    if (nz(t.sub).toLowerCase() !== w.sub.toLowerCase()) return 'subreddit ' + (i + 1) + ': ' + t.sub; if (nz(po.ptitle).replace(/^"|"$/g, '') !== nz(w.title).replace(/^"|"$/g, '')) return 'title ' + (i + 1) + ': ' + po.ptitle; if (nz(po.body) !== nz(w.body)) return 'body ' + (i + 1) + ': ' + po.body
    if (cs.length !== w.cs.length) return 'comments of ' + (i + 1) + ': ' + cs.length + ' of ' + w.cs.length; for (let j = 0; j < cs.length; j++) if (nz(cs[j].body) !== nz(w.cs[j])) return 'comment ' + (i + 1) + '.' + (j + 1) + ': ' + cs[j].body }
  return ''
}
test('posts to make: thousands of layouts are read exactly', () => {
  const R = +(process.env.ROUNDS || 20000), by = {}, bad = []; let n = 0; const kinds = new Set()
  while (n < R) { const g = gen(); if (!g) continue; n++; kinds.add(g.key); const e = check(g); if (e) { bad.push([g, e]); const k = g.key.split(' ').slice(0, 7).join(' '); by[k] = (by[k] || 0) + 1 } }
  if (process.env.SHOW) { console.log(n, 'plans,', kinds.size, 'different layouts, wrong:', bad.length); console.log(Object.entries(by).sort((p, q) => q[1] - p[1]).slice(0, 14)); bad.slice(0, +process.env.SHOW).forEach(([g, e]) => console.log('=====', g.key, '\n!!', e.slice(0, 260), '\n' + g.s.slice(0, 900))) }
  assert.equal(bad.length, 0, bad.length + ' of ' + n + ' wrong')
})
