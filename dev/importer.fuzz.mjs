// 10,000 generated plans in many wordings. Each must read into the right tasks, links, subreddits and comments with no AI.
// Run: node --test dev/importer.fuzz.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const X = createRequire(import.meta.url)('../importer.js')
let seed = 20261225
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
const pick = (a) => a[Math.floor(rnd() * a.length)]
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1))
const SUBS = ['centuryhomes', 'HomeMaintenance', 'airconUK', 'hvacadvice', 'AskContractors', 'DIY', 'Spain', 'learnspanish', 'sales', 'smallbusiness', 'RealEstate', 'HomeImprovement']
const WORDS = 'we used it during our renovation and liked how clean the finish looked compared with older options measure the opening first because listed sizes differ from the visible face ask your installer before the ceiling work starts worth comparing a few brands budget airflow noise layout custom lengths adjustable useful detail honestly depends on your setup'.split(' ')
const sentence = () => { const n = int(8, 22); let s = Array.from({ length: n }, () => pick(WORDS)).join(' '); return s[0].toUpperCase() + s.slice(1) + pick(['.', '.', '.', '!', '?']) }
const para = () => Array.from({ length: int(1, 4) }, sentence).join(' ')
const commentText = () => Array.from({ length: int(1, 3) }, para).join('\n\n')
const slug = () => Array.from({ length: int(2, 5) }, () => pick(WORDS)).join('_')
const pid = () => Array.from({ length: int(6, 7) }, () => pick('abcdefghijklmnopqrstuvwxyz0123456789')).join('')
const SEP = ['—', '–', '-', ':', '.', ' —', ' -']
const HEAD = (n, sub) => {
  const kw = pick(['Task', 'Task', 'Task', 'Post', 'Item', 'Step']), sp = pick(SEP).trim(), sr = pick(['r/' + sub, '/r/' + sub, 'r/' + sub, '(r/' + sub + ')'])
  return pick([`${kw} ${n} ${sp} ${sr}`, `${kw} ${n}: ${sr}`, `${kw} ${n} ${sp} ${sr}`, `${kw} ${n}\nSubreddit: ${sub}`, `${kw} ${n}\nr/${sub}`, `**${kw} ${n}** ${sp} ${sr}`, `${n}. ${kw} ${sp} ${sr}`.replace(/^(\d+)\. (Task|Post|Item|Step)/, `${kw} $1`)])
}
const GO = ['Go to this post', 'Go to this post', 'Go to this thread', 'Post link', 'Thread', 'Link to the post', 'Link', 'Reddit post', 'Open this post', 'Comment on this post']
const DESC = ['homeowner renovating an older house', 'homeowner replacing old grilles', 'a contractor sharing experience', 'first-time buyer', 'someone who did a ducted AC install', 'DIY renovator on a budget', 'landlord updating rentals', 'architect', 'student', 'long-time reader']
const CW = ['Sample comment', 'Sample comment', 'Suggested comment', 'Draft comment', 'Comment', 'Make this comment', 'Your comment', 'Comment to post', 'Reply', 'Example comment', 'Proposed comment', 'Sample reply', 'Comment 1']
function labelFor(w) {
  const d = pick(DESC), s = pick(['—', '–', '-', '—', '(', 'for', 'from'])
  if (/^(Make this comment|Comment to post|Comment|Comment 1|Your comment)$/.test(w) && rnd() < 0.5) return w + ':'
  if (s === '(') return `${w} (${d}):`
  if (s === 'for' || s === 'from') return `${w} ${s} a ${d}:`
  return `${w} ${s} ${d}:`
}
function gen() {
  const n = int(1, 5), tasks = [], out = []
  for (let i = 1; i <= n; i++) {
    const sub = pick(SUBS), id = pid(), link = pick([`https://www.reddit.com/r/${sub}/comments/${id}/`, `https://www.reddit.com/r/${sub}/comments/${id}/${slug()}/`, `https://reddit.com/r/${sub}/comments/${id}/${slug()}`, `https://old.reddit.com/r/${sub}/comments/${id}/`])
    const text = commentText(), lab = labelFor(pick(CW)), go = pick(GO)
    tasks.push({ sub, id, text })
    const sameLine = rnd() < 0.25, blank1 = rnd() < 0.5 ? '\n' : '', blank2 = rnd() < 0.7 ? '\n' : '', q = rnd() < 0.12
    let b = HEAD(i, sub) + '\n' + (sameLine ? `${go}: ${link}` : `${go}:${rnd() < 0.5 ? '\n' : ' \n'}${link}`) + '\n' + blank1
    b += lab + (rnd() < 0.2 ? ' ' + (q ? '"' + text.replace(/\n\n/g, ' ') + '"' : text.replace(/\n\n/g, ' ')) : '\n' + blank2 + (q ? '"' + text.replace(/\n\n/g, ' ') + '"' : text))
    if (rnd() < 0.2) tasks[tasks.length - 1].text = tasks[tasks.length - 1].text.replace(/\n\n/g, ' ')
    else if (b.endsWith(text.replace(/\n\n/g, ' ')) && !text.includes('\n')) { /* single paragraph */ }
    out.push(b)
  }
  return { raw: out.join('\n'.repeat(int(1, 4))), tasks }
}
const norm = (x) => String(x).replace(/\s+/g, ' ').trim()
test('10,000 generated plans read correctly without AI', () => {
  let bad = 0
  const shown = []
  for (let k = 0; k < 10000; k++) {
    const { raw, tasks } = gen()
    const r = X.parseText(raw, {})
    let ok = r.length === tasks.length
    if (ok) tasks.forEach((t, i) => {
      const x = r[i], c = x.pieces.filter((p) => p.kind === 'comment'), want = norm(t.text)
      if (!(x.sub === t.sub && x.thread && x.thread.includes('/comments/' + t.id) && c.length === 1 && norm(c[0].body) === want && !x.pieces.some((p) => p.kind === 'post'))) ok = false
    })
    if (!ok) { bad++; if (shown.length < 3) shown.push(raw.slice(0, 700) + '\n=> ' + JSON.stringify(r.map((x) => [x.sub, x.thread, x.pieces.map((p) => p.kind + ':' + norm(p.body).slice(0, 40))]))) }
  }
  assert.equal(bad, 0, bad + ' of 10000 failed\n' + shown.join('\n-----\n'))
})
