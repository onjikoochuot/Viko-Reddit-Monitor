// Reports made by tools (opportunity reports, lead lists, alerts, exported PDFs): 864 different layouts, each with fresh words.
// Every combination of 12 headings x 12 field orders x 6 page styles is one scenario; labels, facts and texts are picked at random.
// Run: node --test dev/importer.reports.mjs      ROUNDS=20 for a longer run, SHOW=1 to print the first failures
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const X = createRequire(import.meta.url)('../importer.js')
let a = +(process.env.SEED || 7)
const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const pick = (x) => x[Math.floor(rnd() * x.length)], int = (p, q) => p + Math.floor(rnd() * (q - p + 1)), chance = (p) => rnd() < p
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const SUBS = ['SkincareAddiction', 'Coffee', 'AskUK', 'smallbusiness', 'personalfinance', 'dogs', 'HomeImprovement', 'running', 'SaaS', 'travel', '30PlusSkinCare', 'BuyItForLife', 'marketing', 'languagelearning', 'tea']
const TOPIC = ['dry sensitive skin', 'a first espresso machine', 'moving house with two cats', 'invoice software', 'a leaking roof', 'marathon shoes', 'learning Spanish at 40', 'a wool coat that lasts', 'pricing a small service', 'a trip in the rainy season', 'sleep after night shifts', 'dog food for an older lab']
const TITLE = [(t) => `[Product Request] Best option for ${t}?`, (t) => `[Routine Help] Anything to add?`, (t) => `Anyone else struggling with ${t}`, (t) => `What do you use for ${t}? Budget is 200`, (t) => `${cap(t)}: what should I do?`, (t) => `I tried 3 things for ${t} and none worked`, (t) => `Why is ${t} so hard`, (t) => `How do I start with ${t}?`]
const S1 = ['With {t}, it often helps to start with one small change', 'We usually look at the basics first when people ask about {t}', "I'd keep it simple for {t} and change one thing at a time", 'The part most people miss with {t} is the first week', 'For {t}, the reviews matter less than how it fits your day', 'Two things made the difference for {t}: patience and a plan', 'It depends on your budget, but {t} does not need to be expensive', 'Honestly, {t} gets easier once the routine is set', 'Ask for the price in writing before you decide on {t}', "Why this works: you're removing the thing that causes the problem", 'My comment is only about {t}, the rest of the post is already covered']
const S2 = ['Keep notes for 2 weeks', 'That way you can see what really helped', 'Try it for 30 days, then compare', 'If it gets worse, stop and ask someone who can look at it', 'A cheaper version is fine to start with', 'You can always add more later', 'Most of the time the simple version wins', 'Would you rather save money or time', 'This is the part I would not skip']
const OPEN = ["I run support at Northwind, so I hear this one every week", 'Disclosure: I work at Fernhill', 'I work with a small shop that sells this, so take it with a grain of salt', '', '', '']
const sent = (x) => x + pick(['.', '.', '.', '.', '!', '?'])
// a paragraph never OPENS with "Why this works:" (nobody could tell that from a label), but the words do come later in it
const para = (t, o) => [o, ...Array.from({ length: int(2, 4) }, (_, i) => pick(chance(0.55) ? (i || o ? S1 : S1.filter((x) => !/:/.test(x))) : S2).replace('{t}', t))].filter(Boolean).map(sent).join(' ')
const list = () => { const b = pick(['- ', '• ', 'n']); return Array.from({ length: int(2, 4) }, (_, i) => (b === 'n' ? (i + 1) + '. ' : b) + pick(['Start small', 'Check the return policy', 'Read the label twice', 'Write down the cost', 'Ask two friends', 'Wait one week'])).join('\n') }
const reply = (t) => { const p = [para(t, pick(OPEN))]; if (chance(0.4)) p.push(para(t)); if (chance(0.15)) p.push(list()); if (chance(0.1)) p.push(para(t)); return p.join('\n\n') }
const WHY = ['The question is about {t}, and the poster gives enough detail to answer it well. People who search for this later will find the same thread', 'Good match for {t}: the thread is new, the tone is friendly and only a few people have answered. A short comparison would help', 'The poster asks for advice on {t} and nobody has given a full answer yet, so a helpful reply can stand out', 'High buying intent: they mention {t} and a budget. A calm answer that compares two options can work well here']
const why = (t) => pick(WHY).replace('{t}', t) + '.'
const RL = ['Suggested reply', 'Suggested comment', 'Recommended response', 'Draft reply', 'AI-generated reply', 'AI reply', 'Generated comment', 'Your reply', 'Ready-to-post comment', 'Proposed answer', 'Sample reply', 'Reply draft', 'Comment draft', 'Reply', 'Comment', 'Response', 'Suggested Response', 'SUGGESTED REPLY', 'suggested reply', 'Copy-ready reply', 'Reply text', 'What to say', 'What to post', 'Suggested reply (helpful tone)', 'Reply option 1', 'Final comment', 'Personalized reply', 'Recommended comment', 'Reply to post', 'Reply suggestion', 'Here’s your reply', 'Paste this reply', 'Expert answer', 'Natural reply', 'Suggested text', 'Suggested message', 'Brand reply', 'Suggested wording']
const RU = ['Words to go with', 'Ready for the thread', 'Our contribution', 'The pitch', 'Say it like that', 'Helpful take']
const WL = ['Why this thread', 'Why this opportunity', 'Why it matters', 'Reason', 'Relevance', 'Why this post', 'Rationale', 'Context', 'Why it is a fit', 'Fit', 'Summary', 'Analysis', 'Opportunity', 'Why we picked it', 'Buyer intent', 'Reasoning', 'WHY THIS THREAD', 'Match reason']
const LL = ['Thread', 'Link', 'URL', 'Post', 'Post link', 'Thread URL', 'Reddit link', 'Thread link', 'Permalink', 'Source', 'Post URL', 'View thread', 'Original post', 'Discussion', 'Open on Reddit']
const SL = ['Subreddit', 'Community', 'Sub', 'subreddit', 'SUBREDDIT']
const FACT = [() => ['Upvotes', int(1, 900)], () => ['Comments', int(0, 300)], () => ['Relevance score', int(50, 99) + '/100'], () => ['Score', '0.' + int(50, 99)], () => ['Intent', pick(['High', 'Medium', 'Buying'])], () => ['Priority', pick(['High', 'Low', 'P1'])], () => ['Posted', int(2, 23) + ' hours ago'], () => ['Author', 'u/' + pick(['river_stone', 'tea4two', 'Old-Maple-22'])], () => ['Status', pick(['Awaiting review', 'Pending approval', 'New'])], () => ['Keywords', pick(['budget, beginner', 'gentle, simple', 'best, 2026'])], () => ['Sentiment', pick(['Neutral', 'Frustrated'])], () => ['Date', '2026-12-' + int(10, 28)], () => ['Tone', pick(['Helpful', 'Friendly, short'])], () => ['Ranking on Google', '#' + int(1, 9)], () => ['Recommended account', pick(['Main', 'Aged account'])], () => ['Engagement', pick(['High', 'Low'])]]
const INST = ['Post from an account with history — it names the shop once.', 'Post this from an account with some karma.', 'Edit before posting to match your voice.', 'Personalize this before posting.', 'Use your own account for this one.', "Don't include links in the first comment.", '']
const HEAD = [(n, t) => `${n}. ${t}`, (n, t) => `${n}) ${t}`, (n, t) => `Opportunity ${n}: ${t}`, (n, t) => `#${n} ${t}`, (n, t) => `Opportunity ${n}\n${t}`, (n, t, N) => `Thread ${n} of ${N} — ${t}`, (n, t, N, u) => `## ${n}. [${t.replace(/[[\]]/g, '')}](${u})`, (n, t) => `Lead #${n} | ${t}`, (n, t) => `🔥 ${n}. ${t}`, (n, t) => `${n}. ${t} Generated Dec ${int(10, 27)}, 2026`, () => '', () => '']
const ORDER = [['why', 'sub', 'link', 'why2', 'rep'], ['sub', 'link', 'facts', 'why', 'rep'], ['link', 'rep'], ['sub', 'facts', 'link', 'rep'], ['facts', 'link', 'why', 'rep'], ['link', 'sub', 'why', 'rep', 'after'], ['why', 'link', 'rep', 'after'], ['sub', 'why', 'rep', 'link'], ['facts', 'why', 'rep', 'link'], ['subx', 'link', 'why', 'rep'], ['sublink', 'facts', 'why', 'rep'], ['link', 'op', 'why', 'rep']]
const PAGE = ['plain', 'plain', 'wrap', 'pages', 'buttons', 'table']
const FIRST = [['why'], ['sub', 'link']]
export function gen(hi, oi, pi) {
  const N = pick([1, 2, 3, 4, 5, 5, 8]), page = PAGE[pi], O = ORDER[oi], rl = pick(chance(0.12) && N > 1 && O.includes('why') ? RU : RL), wl = pick(WL), ll = pick(LL), sl = pick(SL), style = pick(['colonline', 'colonnext', 'bare', 'bold']), facts = Array.from({ length: int(2, 4) }, () => pick(FACT)).filter((f, i, A) => A.indexOf(f) === i), inst = chance(0.35) ? pick(INST) : '', gap = pick(['\n', '\n', '\n\n']), al = pick(['Tips', 'Next steps', 'Best time to post', 'Risk'])
  const lbl = (l, v, block) => { const b = style === 'bold' ? '**' : ''; if (page === 'table' && !block) return `| ${l} | ${v} |`; if (style === 'bare' && block) return `${l}\n${v}`; if (style === 'colonnext' && block) return `${l}:\n${v}`; return b ? `**${l}:** ${v}` : `${l}: ${v}` }
  const want = [], items = []
  let last = ''
  for (let n = 1; n <= N; n++) {
    const t = pick(TOPIC), title = pick(TITLE)(t), sub = pick(SUBS), id = '1y' + Math.floor(rnd() * 1e9).toString(36).padStart(6, 'a').slice(0, 6), url = `https://www.reddit.com/r/${sub}/comments/${id}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 45).replace(/_$/, '')}/`, body = reply(t)
    const h = HEAD[hi](n, title, N, url), inHead = hi === 6
    const parts = O.map((k) => k === 'why' ? lbl(wl, why(t), true) : k === 'why2' ? lbl(wl === 'Why this thread' ? 'Why this post' : 'Why this thread', why(t), true) : k === 'sub' ? lbl(sl, 'r/' + sub) : k === 'subx' ? 'r/' + sub : k === 'sublink' ? (page === 'table' ? lbl(sl, 'r/' + sub) + '\n' + lbl(ll, url) : `${sl}: r/${sub} ${ll === 'Original post' || ll === 'Discussion' || ll === 'Open on Reddit' || ll === 'View thread' || ll === 'Reddit link' ? 'Thread' : ll}: ${url}`) : k === 'link' ? (inHead ? '' : pick([1, 1, 1, 0]) || !h ? lbl(ll, url) : `${ll}:\n${url}`) : k === 'facts' ? facts.map((f) => lbl(...f())).join('\n') : k === 'op' ? lbl('Original post text', pick(S2) + '. ' + title, true) : k === 'after' ? lbl(al, pick(S2) + '.', true) : lbl(rl, (inst ? (style === 'colonline' || style === 'bold' ? '\n' : '') + inst + '\n' : '') + body, true)).filter(Boolean)
    if (!h && !['sub', 'subx', 'sublink', 'why', 'facts', 'link'].includes(O[0])) return null
    if (!h && O.indexOf('link') > O.indexOf('rep')) { /* the link comes last and nothing marks a new item but the first label */ }
    items.push([h, parts.join(gap)].filter(Boolean).join('\n')); want.push({ url, sub, body, inst }); last = al
  }
  let s = items.join(pick(['\n\n', '\n\n\n', '\n\n---\n\n']))
  const top = pick(['', 'Reddit Leads Report\nnorthwind.example.com\n' + N + ' leads waiting\n\n', 'WEEKLY PLAN\nReddit report\nExported\nJanuary 4, 2027 at 09:15 AM\nThe leads below are waiting for your approval, each one with the reason it was chosen.\n\n', 'Here are your Reddit alerts for today.\n\n', '# Weekly Reddit leads\n\n'])
  s = top + s + pick(['', '', '\n\nGenerated by Get Found - AI report'])
  if (page === 'wrap' || page === 'pages') {
    const w = int(88, 118)
    let L = s.split('\n').flatMap((l) => { if (l.length <= w || /reddit\.com/.test(l)) return [l]; const o = []; let c = ''; l.split(' ').forEach((x) => { if ((c + ' ' + x).trim().length > w) { o.push(c); c = x } else c = (c + ' ' + x).trim() }); if (c) o.push(c); return o })
    if (page === 'pages') { const per = int(26, 44), o = [], tot = Math.ceil(L.length / per); L.forEach((l, i) => { o.push(l); if ((i + 1) % per === 0 || i === L.length - 1) { const p = Math.floor(i / per) + 1; pick([() => o.push('01/04/27, 9:15 AM Weekly Plan — Reddit Leads', `https://admin.example.com/app/leads ${p}/${tot}`), () => o.push(`Page ${p} of ${tot}`), () => o.push(`- ${p} -`), () => o.push(`https://app.example.com/report ${p}/${tot}`)])() } }); L = o }
    s = L.join('\n')
  }
  if (page === 'buttons') s = s.split('\n').flatMap((l) => (/^\s*(?:\| )?(?:Subreddit|Community|Sub)\b/i.test(l) ? [l] : [l])).join('\n').replace(/\n\n(?=\S)/g, () => (chance(0.12) ? '\n\n' : '\n\n')) + '\nApprove\nReject'
  return { s, want, page, rl, n: N }
}
const nz = (x) => String(x).replace(/\s+/g, ' ').trim()
export function check(g) {
  const r = X.vet(X.parseText(g.s, {})), W = g.want
  if (r.length !== W.length) return `count ${r.length} for ${W.length}`
  for (let i = 0; i < W.length; i++) {
    if (r[i].thread !== X.normLink(W[i].url)) return `link of item ${i + 1}: ${r[i].thread}`
    if (r[i].sub !== W[i].sub) return `subreddit of item ${i + 1}: ${r[i].sub}`
    if (r[i].pieces.length !== 1 || r[i].pieces[0].kind !== 'comment') return `pieces of item ${i + 1}: ${r[i].pieces.length}`
    const b = r[i].pieces[0].body; if (nz(b) !== nz(W[i].body)) return `text of item ${i + 1}: got <<${b}>> want <<${W[i].body}>>`
    if (!['wrap', 'pages'].includes(g.page) && b !== W[i].body) return `line breaks of item ${i + 1}: ${JSON.stringify(b)}`
  }
  return ''
}
test('864 report layouts are read exactly', () => {
  const R = +(process.env.ROUNDS || 3); let n = 0; const bad = {}, ex = []
  for (let k = 0; k < R; k++) for (let h = 0; h < HEAD.length; h++) for (let o = 0; o < ORDER.length; o++) for (let p = 0; p < PAGE.length; p++) {
    const g = gen(h, o, p); if (!g) continue; n++
    const e = check(g); if (e) { const kk = `h${h} o${o} ${g.page}`; bad[kk] = (bad[kk] || 0) + 1; if (ex.length < 400) ex.push([kk, e, g]) }
  }
  const nb = Object.values(bad).reduce((x, y) => x + y, 0)
  if (process.env.SHOW) { console.log('plans', n, 'bad', nb); const by = {}; ex.forEach((e) => { const k = 'h' + e[0].split(' ')[0].slice(1) + ' ' + e[1].slice(0, 5); by[k] = (by[k] || 0) + 1 }); console.log(by); const by2 = {}; ex.forEach((e) => { const k = e[0].split(' ')[1]; by2[k] = (by2[k] || 0) + 1 }); console.log(by2); for (const e of ex.sort((x, y) => x[2].s.length - y[2].s.length).slice(0, +process.env.SHOW)) console.log('\n=====', e[0], e[2].rl, '|', e[1].slice(0, 700), '\n' + e[2].s.slice(0, 1500)) }
  assert.equal(nb, 0, nb + ' of ' + n + ' wrong: ' + JSON.stringify(Object.entries(bad).slice(0, 8)))
})
