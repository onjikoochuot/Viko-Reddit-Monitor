// Viko reports: the shared rules. ONE copy, used by the website (Make reports), the report worker (report.mjs)
// and the tests (rules.test.mjs). No network, no browser or Node APIs: pure functions only.
//  - dates are counted in Nairobi time (Africa/Nairobi)
//  - live / deleted / not sure is decided from a link's history, with the same rule as the checker
//    (reddit-api and hyper-service carry a copy of truthOf between the "<truth>" markers; a test keeps them equal)
//  - how posts and comments are paired and grouped in a report

export const TZ = 'Africa/Nairobi'

/* ---------------- dates (Nairobi) ---------------- */
const fmt = (() => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }) } catch { return null } })()
// 'YYYY-MM-DD' of a moment, in Nairobi
export function nbDay(t) {
  if (t == null || t === '') return ''
  const d = t instanceof Date ? t : new Date(typeof t === 'number' && t < 1e11 ? t * 1000 : t)
  if (isNaN(d)) return ''
  if (fmt) { const p = fmt.formatToParts(d), g = (k) => (p.find((x) => x.type === k) || {}).value; return g('year') + '-' + g('month') + '-' + g('day') }
  return new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10) // Nairobi is UTC+3 all year
}
export const nbToday = (now = Date.now()) => nbDay(now)
export function addDays(day, n) { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const inRange = (day, from, to) => !!day && !(from && day < from) && !(to && day > to)
// the date presets of the app, worked out in Nairobi
export function rangeOf(preset, from, to, now = Date.now()) {
  const t = nbToday(now)
  if (preset === 'week') { const wd = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7; return [addDays(t, -wd), t] }
  if (preset === 'd7') return [addDays(t, -6), t]
  if (preset === 'two') return [addDays(t, -13), t]
  if (preset === 'all') return ['', t]
  if (preset === 'month') return [t.slice(0, 8) + '01', t]
  if (preset === 'custom') return [from || '', to || t]
  return [t, t]
}

/* ---------------- links ---------------- */
const RX = /^https?:\/\/(?:www\.|old\.|new\.|np\.|m\.)?reddit\.com\/r\/([^/?#]+)\/comments\/([a-z0-9]+)(?:\/([^/?#]*))?(?:\/([a-z0-9]+))?/i
export const postIdOf = (u) => { const m = String(u || '').match(/\/comments\/([a-z0-9]+)/i); return m ? m[1].toLowerCase() : '' }
export function commentIdOf(u) {
  const m = String(u || '').match(RX); if (!m) return ''
  if (m[3] && m[3].toLowerCase() === 'comment' && m[4]) return m[4].toLowerCase()
  return m[4] ? m[4].toLowerCase() : ''
}
export const isShare = (u) => /reddit\.com\/r\/[^/]+\/s\/[A-Za-z0-9]+/i.test(String(u || '')) || /redd\.it\//i.test(String(u || ''))
export const subOf = (u) => { const m = String(u || '').match(/\/r\/([^/?#]+)/i); return m ? m[1] : '' }
export const postUrlOf = (u) => { const m = String(u || '').match(RX); return m ? 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/' : '' }
export const isCommentLink = (u) => !!commentIdOf(u)
// the same link written differently (old./www., ?utm, trailing slash) gives the same key
export const keyOf = (u) => { const c = commentIdOf(u), p = postIdOf(u); return c ? 'c:' + c : p ? 'p:' + p : 'u:' + String(u || '').toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '') }

/* ---------------- live / deleted / not sure ---------------- */
// <truth>  (copied as-is into supabase/functions/reddit-api and hyper-service; keep it plain JavaScript)
// THE answer, used by the app, the checker, the teammates' "Check" and the reports alike:
// 1) What a logged-out visitor sees when the link itself is opened (a "page check"), or a person's mark "by hand", decides.
//    That is what clients see. A different answer from Reddit's data feed only reopens it after a day (the page is then
//    opened again), so the answer cannot flip back and forth between checks.
// 2) Without a page check: Reddit's data feed. Proof of deletion: shown as [removed]/[deleted], the whole thread read
//    without it (every comment Reddit counts). Missing from a profile is NOT proof (profiles get deleted, suspended or hidden). A note from the old report check "(checked on the page)" and an
//    old entry with no reason are not proof. A check with no proof never counts either way.
// Not sure = 'checking' ("Being confirmed", never deleted); those links get a page check within a few minutes.
const PROOF_GONE = /by hand|gave all (\d+) of the post's \1 comments|shown as \[(?!removed\] or \[deleted\] \(the post\))|uploaded file says deleted|logged-out view|page check|post was removed/
const STRONG = /^page check:|^report check: seen live|logged-out view:|by hand|^comment irrelevant as post was removed/
const OLD_PAGE_CHECK = /checked on the page/
// the link was changed, undone or put back: everything before that is about another link or an earlier try
const RESET = /^(link changed|undone by hand|post undone|post is live again|checked again with the new rule)/
function isProofGone(e) { const m = String((e && e.m) || ''); return m !== '' && !OLD_PAGE_CHECK.test(m) && PROOF_GONE.test(m) }
function decisive(e) { return !!e && (e.s === 'live' || e.s === 'removed') && !/^no proof/.test(String(e.m || '')) }
function isStrong(e) { const m = String((e && e.m) || ''); return decisive(e) && !OLD_PAGE_CHECK.test(m) && STRONG.test(m) }
// -> { s: 'live' | 'removed' | 'checking', proven: true/false }
function truthOf(hist, publishedAt, now) {
  let h = Array.isArray(hist) ? hist : []
  for (let i = h.length - 1; i >= 0; i--) if (RESET.test(String((h[i] && h[i].m) || ''))) { h = h.slice(i + 1); break }
  now = now || Date.now()
  let newer = null
  for (let i = h.length - 1; i >= 0; i--) { // 1) the newest page check (or mark by hand)
    const e = h[i]
    if (!decisive(e)) continue
    if (isStrong(e)) {
      if (newer && newer.s !== e.s && now - (Number(e.t) || 0) > 864e5) return { s: 'checking', proven: false }
      return { s: e.s, proven: true }
    }
    if (!newer) newer = e
  }
  let doubt = false // 2) a newer 'deleted' without proof makes an older 'live' uncertain: then it is 'checking'
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i]
    if (!decisive(e)) continue
    if (e.s === 'live') return doubt ? { s: 'checking', proven: false } : { s: 'live', proven: true }
    if (isProofGone(e)) return { s: 'removed', proven: true }
    doubt = true
  }
  if (!doubt && h.some((e) => e && e.s === 'live')) return { s: 'live', proven: false }
  const pub = publishedAt ? new Date(publishedAt).getTime() : 0
  if (!doubt && pub && now - pub < 864e5) return { s: 'live', proven: false }
  return { s: 'checking', proven: false }
}
// What counts as deleted: only the text itself. A deleted, suspended or hidden PROFILE proves nothing: when the words of the
// post or comment can still be read, it is live. Shown as [removed], [deleted] or [ Removed by Reddit ... ] = deleted.
const GONE_TEXT = /^\[\s*(?:removed|deleted)\b[^\]]*\]$/i
function textGone(t) { return GONE_TEXT.test(String(t == null ? '' : t).trim()) }
function commentSeen(body) { const t = String(body == null ? '' : body).trim(); return !t ? 'unknown' : textGone(t) ? 'removed' : 'live' }
function postSeen(p) {
  if (!p) return 'unknown'
  const text = String(p.selftext || '').trim(), title = String(p.title || '').trim()
  if (p.removed_by_category || p.removed || textGone(text) || textGone(title)) return 'removed'
  if (/^\[deleted\]$/i.test(String(p.author || '').trim()) && !text) return 'unknown' // no words to judge by: the page is opened
  return title || text ? 'live' : 'unknown'
}
// </truth>
export { truthOf, isProofGone, isStrong, PROOF_GONE, textGone, commentSeen, postSeen }
// a piece (row of the pieces table) -> 'live' | 'removed' | 'checking'
export const truthOfPiece = (p, now) => truthOf(p && p.hist, p && p.published_at, now)

// The report worker combines what it saw now: the page as a logged-out visitor (only the exact comment counts), the
// Reddit API, and the saved proof. -> 'live' | 'removed' | 'unsure'
export function decide({ page = 'unknown', api = 'unknown', saved = null } = {}) {
  if (page === 'removed') return 'removed'          // a logged-out view shows [removed]: deleted
  if (page === 'live') return 'live'                // the exact comment/post is on the page with its words
  if (api === 'removed' || api === 'live') return api
  if (saved && saved.proven && (saved.s === 'live' || saved.s === 'removed')) return saved.s
  return 'unsure'
}

// What an opened page shows for one post or comment. Read from the page: { found, body (its own text), hasBody, media, flag
// (Reddit's own removed/deleted mark), author, text (everything in the element) } -> 'live' | 'removed' | 'unknown'
const BANNER = /^(?:sorry, )?(?:this )?(?:post|comment) (?:was |has been )?(?:removed|deleted)\b/i
export function pageSeen(i) {
  if (!i || !i.found) return 'unknown'
  const body = String(i.body || '').replace(/\s+/g, ' ').trim(), text = String(i.text || '').replace(/\s+/g, ' ').trim()
  if (i.kind === 'post' && /sorry, this post (?:was|has been) (?:removed|deleted)|this post (?:was|has been) (?:removed|deleted) by/i.test(text.replace(body || '\u0000', ' '))) return 'removed'
  if (i.hasBody && (body || i.media)) return textGone(body) || (body.length < 140 && BANNER.test(body)) ? 'removed' : 'live' // its own words decide
  if (i.flag || /\[\s*removed\b[^\]]*\]|(?:removed|deleted) by (?:the )?(?:moderators?|reddit|the author|the person who)|removed by reddit|(?:comment|post) (?:was |has been )?(?:removed|deleted) by/i.test(text.slice(0, 400))) return 'removed'
  if (/^\[deleted\]$/i.test(String(i.author || '').trim())) return 'unknown' // only the profile is gone, no words to judge by
  return text ? 'live' : 'unknown'
}
// Reddit's message when the whole community or page is closed to everyone
export const PAGE_GONE = /this community (?:has been|was|is) (?:banned|private)[^.]{0,40}|r\/\w+ (?:has been|was|is) (?:banned|private)[^.]{0,40}|page not found|sorry, this (?:post|comment) (?:was|has been) (?:removed|deleted)[^.]{0,60}/i
export const POST_GONE_WHY = 'comment irrelevant as post was removed'

/* ---------------- which work goes in a report ---------------- */
// tasks: [{id, sub, thread, trashed_at}], pieces: [{id, task_id, brand_id, kind, url, status, hist, published_at, score}]
// inc: 'live' | 'all' | 'gone'. Returns rows for the table and the report; rows with on=false are listed but not sent
// for capture (their reason is shown, and goes on the "not included" page).
export function buildRows({ tasks = [], pieces = [], brandId = '', from = '', to = '', inc = 'live', now = Date.now() }) {
  const tk = new Map(tasks.map((t) => [t.id, t]))
  const ps = pieces.filter((p) => (!brandId || p.brand_id === brandId) && p.url && p.published_at && p.status !== 'todo' && !(tk.get(p.task_id) || {}).trashed_at)
  const truth = new Map(ps.map((p) => [p.id, truthOfPiece(p, now)]))
  const ownPost = new Map() // post id -> our post piece (newest wins)
  ps.filter((p) => p.kind === 'post').forEach((p) => { const id = postIdOf(p.url); if (id) ownPost.set(id, p) })
  const want = (s) => inc === 'live' ? s !== 'removed' : inc === 'gone' ? s === 'removed' : true
  const rows = [], seen = new Set()
  const push = (r) => { const k = r.kind === 'post' ? keyOf(r.post) : keyOf(r.comment); if (seen.has(k)) return; seen.add(k); rows.push(r) }
  for (const p of ps) {
    const day = nbDay(p.published_at)
    if (!inRange(day, from, to)) continue
    const t = tk.get(p.task_id) || {}, tr = truth.get(p.id)
    if (p.kind === 'post') {
      const ok = want(tr.s)
      push({ kind: 'post', post: p.url, comment: '', sub: subOf(p.url) || t.sub || '', date: day, piece_id: p.id, task_id: p.task_id, truth: tr.s, proven: tr.proven, score: p.score ?? null,
        on: ok, locked: !ok, why: ok ? (tr.s === 'checking' ? 'Not sure yet: checked again when the report is made' : '') : inc === 'live' ? 'Deleted on Reddit (proven)' : 'Live, so not in a deleted-only report' })
      continue
    }
    if (p.kind !== 'comment') continue
    // the post this comment sits under: its own link says which post it is. The task's post is only used for a
    // short share link (no post id in it). A task whose post is a different thread does not move the comment.
    const pid = postIdOf(p.url)
    let postPiece = pid ? ownPost.get(pid) : null
    if (!pid) { const tp = ps.find((x) => x.task_id === p.task_id && x.kind === 'post'); postPiece = tp || null }
    const post = postPiece ? postPiece.url : pid ? postUrlOf(p.url) : (t.thread || '')
    const ptr = postPiece ? truth.get(postPiece.id) : null
    const postGone = !!(ptr && ptr.s === 'removed')
    const s = postGone ? 'removed' : tr.s
    const ok = want(s)
    let why = ''
    if (!ok) why = inc === 'live' ? (postGone && tr.s !== 'removed' ? 'Its post was deleted on Reddit (proven)' : 'Deleted on Reddit (proven)') : 'Live, so not in a deleted-only report'
    else if (!post) why = 'The post could not be worked out from the comment link'
    else if (s === 'checking') why = 'Not sure yet: checked again when the report is made'
    push({ kind: 'comment', post, comment: p.url, sub: subOf(p.url) || t.sub || '', date: day, piece_id: p.id, post_piece_id: postPiece ? postPiece.id : null, own_post: !!postPiece, task_id: p.task_id,
      truth: s, proven: postGone ? true : tr.proven, what: postGone ? (tr.s === 'removed' ? 'both' : 'post') : 'comment', score: p.score ?? null,
      on: ok && !!post, locked: !ok || !post, why })
  }
  return sortRows(rows)
}
// by date, then our posts before comments (stable)
export function sortRows(rows) { return rows.map((r, i) => [r, i]).sort((a, b) => (a[0].date || '') < (b[0].date || '') ? -1 : (a[0].date || '') > (b[0].date || '') ? 1 : a[1] - b[1]).map((x) => x[0]) }

/* ---------------- report order and headings ---------------- */
// items: [{ kind?: 'post'|'comment', post, comment }]. Our own post first, then the comments under it; comments under the
// same post written by someone else are kept together too. Each item appears once.
const kindOf = (it) => it.kind === 'post' || (!it.comment && it.kind !== 'comment') ? 'post' : 'comment'
export function groupItems(items) {
  const own = new Set(), groups = new Map(), order = [], dup = new Set()
  for (const it of items) if (kindOf(it) === 'post') { const p = postIdOf(it.post); if (p) own.add(p) }
  items.forEach((it, i) => {
    const k1 = kindOf(it) === 'post' ? keyOf(it.post) : keyOf(it.comment)
    if (dup.has(k1)) return; dup.add(k1)
    const p = postIdOf(it.post) || postIdOf(it.comment)
    const key = p ? (own.has(p) ? 'g' : 'o') + p : 'i' + i
    if (!groups.has(key)) { groups.set(key, []); order.push(key) }
    groups.get(key).push(it)
  })
  return order.flatMap((k) => { const g = groups.get(k); return g.filter((x) => kindOf(x) === 'post').concat(g.filter((x) => kindOf(x) === 'comment')) })
}
// one heading per item, in grouped order:
//   POST n  ·  COMMENT k OF m UNDER POST n  ·  COMMENT n (on someone else's post)  ·  COMMENT n · k OF m ON THE SAME POST
export function headings(list) {
  const postNo = new Map(), sibs = new Map(); let nPost = 0, nOther = 0
  for (const it of list) if (kindOf(it) === 'comment') { const p = postIdOf(it.post) || postIdOf(it.comment); sibs.set(p, (sibs.get(p) || []).concat([it])) }
  return list.map((it) => {
    const p = postIdOf(it.post) || postIdOf(it.comment)
    if (kindOf(it) === 'post') { nPost++; if (p && !postNo.has(p)) postNo.set(p, nPost); const s = sibs.get(p) || []; return { h: 'POST ' + nPost, under: 0, kind: 'post', nComments: s.length } }
    const s = sibs.get(p) || [], k = s.indexOf(it) + 1, pn = postNo.get(p)
    if (pn) return { h: 'COMMENT ' + k + ' OF ' + s.length + ' UNDER POST ' + pn, under: pn, kind: 'comment', k, of: s.length }
    nOther++
    return { h: 'COMMENT ' + nOther + (s.length > 1 ? ' · ' + k + ' OF ' + s.length + ' ON THE SAME POST' : ''), under: 0, kind: 'comment', k, of: s.length, other: true }
  })
}
export function counts(items) {
  const L = items.filter((i) => !i.gone), subs = new Set(items.map((i) => String(i.sub || subOf(i.comment || i.post)).toLowerCase()).filter(Boolean))
  const nPost = items.filter((i) => kindOf(i) === 'post').length
  const up = L.reduce((a, i) => a + (Number.isFinite(+i.score) && i.score !== null && i.score !== '' ? +i.score : 0), 0)
  return { nPost, nCom: items.length - nPost, live: L.length, deleted: items.length - L.length, upvotes: up, subs: subs.size }
}

/* ---------------- retries ---------------- */
// Which failures are worth another go (network, proxy, Reddit busy or blocking, page not loaded), and which are final.
export function retryable(reason) {
  const r = String(reason || '')
  if (/no post link|not a reddit comment link|deleted-only|is live, so|no longer live|was deleted|not proven deleted|post could not be worked out/i.test(r)) return false
  return /network|proxy|socks|tunnel|timeout|timed out|slow down|blocked|could not capture|could not check|could not read|not found on the page|short .*link could not|not sure|needs manual check|429|5\d\d/i.test(r)
}
export const isProxyError = (msg) => /SOCKS|PROXY|TUNNEL|ERR_CONNECTION|ECONNRESET|ECONNREFUSED|EHOSTUNREACH/i.test(String(msg || ''))
