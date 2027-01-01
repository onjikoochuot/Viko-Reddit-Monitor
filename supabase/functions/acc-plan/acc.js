/* Accountability partner: the planning engine (no AI, no network, no cost).
   Shared by the website (window.ACC) and the daily planner on the server (supabase/functions/acc-plan/acc.js is an exact copy;
   dev/acc.test.mjs fails if they differ). Tests: node --test dev/acc.test.mjs
   Words used here:
   - type: post (our new post), post_comment (a comment under our own post), comment (on someone else's thread), reply (to a comment)
   - week: the brand's week in Nairobi time, from its week-start day; days are 'YYYY-MM-DD' strings
   - done = published and live; pending = being confirmed; deleted = removed (does not count, so its slot comes back) */
(function (root) {
  'use strict'
  const MIN = 6e4, HOUR = 36e5, DAY = 864e5
  const TYPES = ['post', 'post_comment', 'comment', 'reply']
  const TNAME = { post: 'new posts', post_comment: 'comments under our posts', comment: 'comments on existing threads', reply: 'replies' }
  const TONE = { post: 'new post', post_comment: 'comment under our post', comment: 'comment on an existing thread', reply: 'reply' }
  const DEF = { gap_min: 17, gap_max: 20, warm_min: 10, warm_max: 20, buffer: 20, part: 10, start: '09:00', evening: '19:00', tz_min: 180, cap_per_person: 20, team_cap: 0, owner: 'Elvis', days: [1, 2, 3, 4, 5, 6], week_start: 1 }
  const MIN_GAP = 10

  /* ---------- settings ---------- */
  function settings(s) {
    const o = Object.assign({}, DEF, s || {})
    const n = (v, d) => (isFinite(+v) && v !== '' && v !== null ? +v : d)
    o.gap_min = Math.max(MIN_GAP, Math.round(n(o.gap_min, DEF.gap_min)))
    o.gap_max = Math.max(o.gap_min, Math.round(n(o.gap_max, DEF.gap_max)))
    o.warm_min = Math.max(MIN_GAP, Math.round(n(o.warm_min, DEF.warm_min)))
    o.warm_max = Math.max(o.warm_min, Math.round(n(o.warm_max, DEF.warm_max)))
    o.buffer = Math.min(200, Math.max(0, Math.round(n(o.buffer, DEF.buffer))))
    o.part = Math.min(50, Math.max(3, Math.round(n(o.part, DEF.part))))
    o.tz_min = Math.round(n(o.tz_min, DEF.tz_min))
    o.cap_per_person = Math.max(1, Math.round(n(o.cap_per_person, DEF.cap_per_person)))
    o.team_cap = Math.max(0, Math.round(n(o.team_cap, 0)))
    if (!/^\d{1,2}:\d{2}$/.test(String(o.start))) o.start = DEF.start
    if (!/^\d{1,2}:\d{2}$/.test(String(o.evening))) o.evening = DEF.evening
    return o
  }

  /* ---------- days (Nairobi by default: UTC+3, no summer time) ---------- */
  const dayOf = (ms, tz) => new Date(+ms + (tz == null ? DEF.tz_min : tz) * MIN).toISOString().slice(0, 10)
  const dayMs = (day, tz) => Date.parse(day + 'T00:00:00Z') - (tz == null ? DEF.tz_min : tz) * MIN // start of that local day, as a real time
  const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
  const dow = (day) => new Date(day + 'T00:00:00Z').getUTCDay() // 0 Sunday .. 6 Saturday
  const atTime = (day, hhmm, tz) => { const [h, m] = String(hhmm).split(':').map(Number); return dayMs(day, tz) + (h * 60 + m) * MIN }
  const hhmm = (ms, tz) => new Date(+ms + (tz == null ? DEF.tz_min : tz) * MIN).toISOString().slice(11, 16)
  function weekOf(day, weekStart) { const ws = weekStart == null ? 1 : +weekStart, back = (dow(day) - ws + 7) % 7, start = addDays(day, -back); return { start, end: addDays(start, 7) } }
  function workDays(week, days, endOn, startOn) { // any window {start, end (not included)}: a week, a month or a campaign
    const on = new Set((days && days.length ? days : DEF.days).map(Number)), out = []
    for (let d = week.start; d < (week.end || addDays(week.start, 7)); d = addDays(d, 1)) if (on.has(dow(d)) && (!endOn || d <= endOn) && (!startOn || d >= startOn)) out.push(d)
    return out
  }
  /* the target period: per week (default), per calendar month, or a total for a campaign (start date to end date) */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  function periodOf(tg, day, set) {
    const k = (tg && tg.period) || 'week'
    if (k === 'month') { const st = day.slice(0, 8) + '01', d = new Date(st + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return { kind: 'month', start: st, end: d.toISOString().slice(0, 10), label: 'in ' + MONTHS[+day.slice(5, 7) - 1] } }
    if (k === 'total') { const st = (tg && tg.start_on) || (tg && tg.updated_at ? dayOf(Date.parse(tg.updated_at), set && set.tz_min) : day), open = !(tg && tg.end_on), en = open ? [addDays(st, 30), addDays(day, 14)].sort()[1] : addDays(tg.end_on, 1); return { kind: 'total', start: st, end: en, open, label: open ? 'in total, since ' + st : 'for the campaign (' + st + ' to ' + addDays(en, -1) + ')' } } // no end date: it runs until it is done, planned over at least the next two weeks
    const w = weekOf(day, tg && tg.week_start != null ? +tg.week_start : (set && set.week_start != null ? set.week_start : 1)); return { kind: 'week', start: w.start, end: w.end, label: 'this week' }
  }
  const PNAME = { week: 'a week', month: 'a month', total: 'in total' }
  /* the share of a target that falls between two days (a week inside a month or a campaign); per type */
  function targetShare(tg, from, to, set) {
    const T = targetsOf(tg), out = {}; TYPES.forEach((k) => { out[k] = 0 }); if (!tg) return out
    const cache = {}
    for (let d = from; d < to; d = addDays(d, 1)) {
      const p = periodOf(tg, d, set); if (d < p.start || d >= p.end) continue
      const wd = cache[p.start] || (cache[p.start] = workDays(p, tg.days, p.kind === 'total' ? null : tg.end_on, p.kind === 'total' ? null : tg.start_on))
      if (!wd.includes(d)) continue
      TYPES.forEach((k) => { out[k] += T[k] / wd.length })
    }
    TYPES.forEach((k) => { out[k] = Math.round(out[k] * 100) / 100; out[k] = Math.round(out[k]) })
    return out
  }

  /* ---------- what a piece of work is ---------- */
  const isReplyLink = (u) => /\/comments\/[a-z0-9]+\/[^/\s?#]*\/[a-z0-9]+/i.test(String(u || '')) || /\/comment\/[a-z0-9]+/i.test(String(u || ''))
  function typeOf(p, t) {
    if (p.kind === 'post') return 'post'
    if (t && (t.kind === 'post' || (t._hasPost))) return 'post_comment'
    return (t && t.reply_to) || isReplyLink(t && t.thread) ? 'reply' : 'comment'
  }
  /* the line of the target a piece counts for. Any kind counts: all in one line. No target for replies: a reply is a comment on an existing post too */
  function typeFor(p, t, tg) { const k = typeOf(p, t); return tg && tg.any_kind ? 'comment' : k === 'reply' && tg && +tg.comments > 0 && !(+tg.replies > 0) ? 'comment' : k }
  const nameFor = (k, tg) => (tg && tg.any_kind && k === 'comment' ? 'posts or comments' : TNAME[k])
  const stateOf = (p) => (!p.url ? 'todo' : p.status === 'live' ? 'live' : p.status === 'removed' ? 'deleted' : 'pending')
  const stateIn = (p, t) => (p.kind === 'comment' && p.url && t && t._postGone ? 'deleted' : stateOf(p)) // our post is gone: the comment under it cannot be seen, so it is gone too
  function taskMap(tasks, pieces) {
    const m = {}; (tasks || []).forEach((t) => { m[t.id] = t })
    ;(pieces || []).forEach((p) => { if (p.kind === 'post' && m[p.task_id]) { m[p.task_id]._hasPost = true; m[p.task_id]._postGone = !!p.url && p.status === 'removed' } })
    return m
  }

  /* ---------- the week's numbers for one brand ---------- */
  function weekCount(pieces, tm, brandId, week, tz, tg) {
    const since = tg && tg.start_at ? Date.parse(tg.start_at) : 0 // counting started at this very moment, not only on this day
    const c = {}; TYPES.forEach((k) => { c[k] = { live: 0, pending: 0, deleted: 0 } })
    ;(pieces || []).forEach((p) => {
      if (p.brand_id !== brandId || !p.url || !p.published_at) return
      const t = tm[p.task_id]; if (!t || t.trashed_at) return
      const d = dayOf(Date.parse(p.published_at), tz); if (d < week.start || d >= week.end || Date.parse(p.published_at) < since) return
      const s = stateIn(p, t); c[typeFor(p, t, tg)][s === 'live' ? 'live' : s === 'deleted' ? 'deleted' : 'pending']++
    })
    return c
  }
  function targetsOf(tg) {
    tg = tg || {}
    const posts = Math.max(0, +tg.posts || 0), cmin = Math.max(0, +tg.cpp_min || 0)
    if (tg.any_kind) return { post: 0, post_comment: 0, comment: posts + Math.max(0, +tg.comments || 0) + Math.max(0, +tg.replies || 0), reply: 0 } // one number, any kind
    return { post: posts, post_comment: posts * cmin, comment: Math.max(0, +tg.comments || 0), reply: Math.max(0, +tg.replies || 0) }
  }

  /* the maths for one type: buffer, what is left, today's share, catch-up */
  function quota(o) {
    const target = Math.max(0, +o.target || 0), buf = Math.max(0, +o.buffer || 0)
    const bt = target ? Math.ceil(target * (1 + buf / 100) - 1e-9) : 0
    const live = +o.live || 0, pending = +o.pending || 0, deleted = +o.deleted || 0
    const wd = o.workDays || [], today = o.today, isWork = wd.includes(today)
    const left = Math.max(0, bt - live - pending)
    const daysLeft = wd.filter((d) => d >= today).length, daysBefore = wd.filter((d) => d < today).length
    const base = wd.length ? Math.ceil(bt / wd.length) : 0
    const todayN = isWork && daysLeft ? Math.ceil(left / daysLeft) : 0
    const expected = wd.length ? Math.min(bt, Math.round((bt * daysBefore) / wd.length)) : 0
    const behind = Math.max(0, expected - live - pending)
    const extra = isWork ? Math.max(0, todayN - base) : 0
    return { target, bt, live, pending, deleted, done: live, left, leftTarget: Math.max(0, target - live), daysLeft, isWork, base, today: todayN, expected, behind, extra }
  }
  function brandWeek(o) { // o: {brand, target(row), pieces, tm, today, set, learned}
    const set = settings(o.set), tg = o.target || {}, week = periodOf(tg, o.today, set)
    const wd = workDays(week, tg.days, week.kind === 'total' ? null : tg.end_on, week.kind === 'total' ? null : tg.start_on)
    const cnt = weekCount(o.pieces, o.tm, o.brand.id, week, set.tz_min, tg), T = targetsOf(tg)
    const buffer = bufferFor(tg, set, o.learned)
    const q = {}; TYPES.forEach((k) => { q[k] = quota(Object.assign({ target: T[k], buffer, workDays: wd, today: o.today }, cnt[k])) })
    const st = statusOf(q, o.brand.name, week.kind === 'week' ? '' : ' ' + week.label, tg)
    return { brand: o.brand, redo: redoOf(o.pieces, o.tm, o.brand.id, week, set.tz_min, tg, q), week, period: week.kind, workDays: wd, buffer, q, status: st.status, reason: st.reason, ended: !!(tg.end_on && tg.end_on < o.today) || o.today >= week.end || o.today < week.start }
  }
  /* what must be made again after a removal, for targets with our own posts:
     the post was removed: a new post with its comments, always; only a comment was removed: a new comment under that post, or (their choice) a new post with its comment */
  function redoOf(pieces, tm, brandId, week, tz, tg, q) {
    const out = { posts: [], comments: [], per: Math.max(0, +(tg && tg.cpp_min) || 0) }; if (!tg || tg.any_kind || !(+tg.posts > 0)) return out
    const since = tg.start_at ? Date.parse(tg.start_at) : 0, by = {}
    ;(pieces || []).forEach((p) => { if (p.brand_id === brandId && p.url && p.published_at && tm[p.task_id] && !tm[p.task_id].trashed_at) (by[p.task_id] = by[p.task_id] || []).push(p) })
    Object.keys(by).forEach((id) => {
      const post = by[id].find((p) => p.kind === 'post'); if (!post) return
      const at = Date.parse(post.published_at), d = dayOf(at, tz); if (d < week.start || d >= week.end || at < since) return
      const it = { task_id: id, sub: subOf(tm[id].sub), url: post.url, at }, s = stateOf(post)
      if (s === 'deleted') return out.posts.push(it)
      const cs = by[id].filter((p) => p.kind === 'comment').map(stateOf), ok = cs.filter((k) => k !== 'deleted').length
      if (cs.includes('deleted') && ok < out.per) out.comments.push(Object.assign(it, { n: out.per - ok }))
    })
    const newest = (a, b) => b.at - a.at, left = (k) => Math.max(0, q[k].target - q[k].live - q[k].pending)
    out.posts = out.posts.sort(newest).slice(0, left('post')) // a removed post that was already replaced is not asked for again
    let room = left('post_comment') - out.posts.length * out.per
    out.comments = out.comments.sort(newest).filter((x) => { if (room <= 0) return false; x.n = Math.min(x.n, room); room -= x.n; return true })
    return out
  }
  function redoLines(w) {
    const r = w && w.redo; if (!r) return []; const where = (x) => (x.sub ? ' in r/' + x.sub : ''), com = (n) => n + ' comment' + (n === 1 ? '' : 's')
    return r.posts.map((x) => ({ must: true, task_id: x.task_id, url: x.url, text: 'Post deleted' + where(x) + '. Required: 1 new post' + (r.per ? ' and ' + com(r.per) + ' under it' : '') + '.' }))
      .concat(r.comments.map((x) => ({ must: false, task_id: x.task_id, url: x.url, text: 'Comment deleted, its post' + where(x) + ' is still live. Put ' + com(x.n) + ' under that post again, or make a new post with its comment (optional).' })))
  }
  function redoAlerts(rows) {
    return (rows || []).filter((w) => !w.none && w.redo && !w.ended && (w.redo.posts.length || w.redo.comments.length)).map((w) => ({ key: 'acc_redo_' + w.brand.id + '_' + w.redo.posts.length + '_' + w.redo.comments.length, brand_id: w.brand.id, level: w.redo.posts.length ? 'problem' : 'warning',
      title: 'Replace deleted work for ' + w.brand.name, detail: redoLines(w).map((l) => l.text).join(' ') }))
  }
  function bufferFor(tg, set, learned) {
    if (tg && tg.buffer !== null && tg.buffer !== '' && +tg.buffer === 0) return 0 // 0 = exactly the target; a deleted item is simply needed again
    const base = tg && tg.buffer != null && tg.buffer !== '' ? Math.max(0, +tg.buffer) : settings(set).buffer
    const r = learned && learned.rate, n = learned && learned.n
    if (r != null && n >= 5 && r > 0.2) return Math.min(80, Math.max(base, base + Math.round((r - 0.2) * 100)))
    return base
  }
  /* green: on pace; yellow: behind but catchable (<= 1.5x the normal day); red: behind more than that, or nothing left in the week */
  function statusOf(q, name, when, tg) {
    let worst = null, rank = 0
    TYPES.forEach((k) => {
      const x = q[k]; if (!x.target) return
      let r = 0
      if (x.live < x.target && x.behind > 0) r = x.daysLeft === 0 || x.today > x.base * 1.5 ? 2 : 1
      if (x.live < x.target && x.daysLeft === 0 && x.left > 0) r = 2
      const need = x.daysLeft ? Math.ceil(x.left / x.daysLeft) : x.left
      const why = name + ': ' + x.live + ' of ' + x.target + ' ' + nameFor(k, tg) + ' done' + (when || '') + ', ' + x.daysLeft + ' day' + (x.daysLeft === 1 ? '' : 's') + ' left' + (x.left ? ', needs ' + need + '/day' : '')
      if (!worst || r > rank || (r === rank && x.left > worst.left)) { worst = { why, left: x.left }; rank = r }
    })
    if (!worst) return { status: 'none', reason: name + ': no targets set' }
    return { status: ['green', 'yellow', 'red'][rank], reason: worst.why }
  }

  /* ---------- learning: removals per brand and subreddit, team output ---------- */
  function learn(pieces, tm, now, days) {
    const since = now - (days || 60) * DAY, byB = {}, bySub = {}
    ;(pieces || []).forEach((p) => {
      if (!p.url || !p.published_at) return; const t = tm[p.task_id]; if (!t) return
      const at = Date.parse(p.published_at); if (at < since) return
      const sub = String(t.sub || '').toLowerCase(), b = (byB[p.brand_id] = byB[p.brand_id] || { n: 0, removed: 0, surv: [] })
      const k = p.brand_id + '|' + sub, s = (bySub[k] = bySub[k] || { brand_id: p.brand_id, sub, n: 0, removed: 0, recent: 0, recentRemoved: 0, surv: [] })
      const gone = p.status === 'removed'
      b.n++; s.n++; if (gone) { b.removed++; s.removed++ }
      if (at >= now - 7 * DAY) { s.recent++; if (gone) s.recentRemoved++ }
      if (gone) { const h = (p.hist || []).find((x) => x && x.s === 'removed'); const life = h && h.t ? (h.t - at) / HOUR : null; if (life != null && life >= 0) { b.surv.push(life); s.surv.push(life) } }
    })
    const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)]) }
    Object.values(byB).forEach((b) => { b.rate = b.n ? b.removed / b.n : 0; b.survH = med(b.surv); delete b.surv })
    Object.values(bySub).forEach((s) => { s.rate = s.n ? s.removed / s.n : 0; s.survH = med(s.surv); s.avoid = s.n >= 4 && s.rate >= 0.5; delete s.surv })
    return { brand: byB, sub: bySub }
  }
  /* each person's real daily output: published items per Nairobi day they worked, last 14 days */
  function capacity(pieces, people, now, set) {
    set = settings(set)
    const since = now - 14 * DAY, per = {}
    ;(pieces || []).forEach((p) => {
      if (!p.url || !p.published_at || !p.submitted_by) return; const at = Date.parse(p.published_at); if (at < since) return
      const d = dayOf(at, set.tz_min), x = (per[p.submitted_by] = per[p.submitted_by] || {}); x[d] = (x[d] || 0) + 1
    })
    const ppl = (people || []).filter((u) => u.status === 'active' && u.role !== 'admin')
    const rows = ppl.map((u) => { const d = per[u.id] || {}, days = Object.keys(d).length, tot = Object.values(d).reduce((a, b) => a + b, 0); return { id: u.id, name: u.name, days, avg: days ? Math.round((tot / days) * 10) / 10 : null } })
    Object.keys(per).forEach((id) => { if (!rows.some((r) => r.id === id)) { const d = per[id], days = Object.keys(d).length; rows.push({ id, name: (people || []).find((u) => u.id === id)?.name || 'someone', days, avg: Math.round((Object.values(d).reduce((a, b) => a + b, 0) / days) * 10) / 10 }) } })
    const learned = rows.filter((r) => r.avg != null), total = set.team_cap || Math.max(set.cap_per_person, Math.round(rows.reduce((a, r) => a + (r.avg != null && r.days >= 2 ? Math.max(r.avg, 3) : r.avg != null ? set.cap_per_person / 2 : set.cap_per_person), 0)))
    return { total, rows, learned: learned.length, manual: !!set.team_cap }
  }

  /* ---------- work that is ready to plan ---------- */
  const subOf = (s) => String(s || '').replace(/^\/?r\//i, '').trim()
  function comsOf(d) { return d && Array.isArray(d.comments) && d.comments.length ? d.comments.map((c) => (typeof c === 'string' ? c : String((c && c.body) || ''))).filter((x) => x.trim()) : String((d && d.first_comment) || '').trim() ? [String(d.first_comment)] : [] }
  /* units: a post (with the comments under it) or a single comment/reply. Tasks first (already in brand tasks), then approved drafts */
  /* what a piece carries: images, videos, other files (the attachment list names each file's type) */
  function mediaOf(att) {
    const m = { img: 0, vid: 0, file: 0, any: 0 }
    ;(Array.isArray(att) ? att : []).forEach((x) => { const t = typeof x === 'string' ? x : x && typeof x === 'object' ? String(x.t || '') : ''; if (!t) m.any++; else if (/^image\//.test(t)) m.img++; else if (/^video\//.test(t)) m.vid++; else m.file++ })
    Object.keys(m).forEach((k) => { if (!m[k]) delete m[k] })
    return m
  }
  const VIDEO_LINK = /(youtube\.com|youtu\.be|vimeo\.com|v\.redd\.it|tiktok\.com|loom\.com|streamable\.com)/i
  function units(o) { // o: {brandId, tasks, pieces, drafts, tm}
    const out = [], byT = {}
    ;(o.pieces || []).forEach((p) => { if (p.brand_id === o.brandId) (byT[p.task_id] = byT[p.task_id] || []).push(p) })
    ;(o.tasks || []).forEach((t) => {
      if (t.brand_id !== o.brandId || t.archived_at || t.trashed_at) return
      const ps = (byT[t.id] || []).slice().sort((a, b) => (a.kind === 'post' ? -1 : 0) - (b.kind === 'post' ? -1 : 0) || (a.sort || 0) - (b.sort || 0))
      const post = ps.find((p) => p.kind === 'post'), coms = ps.filter((p) => p.kind === 'comment')
      const base = { src: 'task', task_id: t.id, seq: t.seq || null, kind: t.kind || (post ? 'post' : 'comment'), sub: subOf(t.sub), reply_to: t.reply_to || '', due: t.due_on || null, at: Date.parse(t.created_at || 0) || 0 }
      // never plan empty work: a post's comments wait for their post (e.g. while it is sent back for changes), a comment needs text and a link
      if (!post && t.kind === 'post') return
      if (post) {
        if (!post.url && !String(post.body || '').trim() && !String(post.ptitle || '').trim()) return
        if (!post.url) out.push(Object.assign({}, base, { type: 'post', piece_id: post.id, title: post.ptitle || '', body: post.body || '', links: post.links || [], att: (post.att || []).length, media: mediaOf(post.att), coms: coms.filter((c) => !c.url && String(c.body || '').trim()).map((c) => ({ piece_id: c.id, sort: c.sort || 0, body: c.body || '', links: c.links || [], att: (c.att || []).length, media: mediaOf(c.att) })) }))
        else if (post.status !== 'removed') coms.filter((c) => !c.url && String(c.body || '').trim()).forEach((c) => out.push(Object.assign({}, base, { type: 'post_comment', piece_id: c.id, body: c.body || '', links: c.links || [], att: (c.att || []).length, media: mediaOf(c.att), thread: post.url, postTitle: post.ptitle || '' })))
      } else if (String(t.thread || '').trim()) coms.filter((c) => !c.url && String(c.body || '').trim()).forEach((c) => out.push(Object.assign({}, base, { type: t.reply_to || isReplyLink(t.thread) ? 'reply' : 'comment', piece_id: c.id, body: c.body || '', links: c.links || [], att: (c.att || []).length, media: mediaOf(c.att), thread: t.thread || '' })))
    })
    ;(o.drafts || []).forEach((d) => {
      if (d.brand_id !== o.brandId || d.trashed_at || d.training || d.status !== 'approved' || d.task_id) return
      const base = { src: 'draft', draft_id: d.id, seq: null, kind: d.kind, sub: subOf(d.sub), due: null, at: Date.parse(d.approved_at || d.created_at || 0) || 0, links: d.links || [], att: (d.att || []).length, media: mediaOf(d.att) }
      if (d.kind === 'post') { if (String(d.body || '').trim() || String(d.title || '').trim()) out.push(Object.assign({}, base, { type: 'post', title: d.title || '', body: d.body || '', coms: comsOf(d).filter((b) => String(b || '').trim()).map((b, i) => ({ sort: i + 1, body: b, links: [] })) })) }
      else if (String(d.body || '').trim() && String(d.thread_url || '').trim()) out.push(Object.assign({}, base, { type: isReplyLink(d.thread_url) ? 'reply' : 'comment', body: d.body || '', thread: d.thread_url || '' }))
    })
    return out
  }
  /* order: tasks with a due date first (soonest), then the oldest; subreddits to avoid and ones used in the last day go later */
  function order(list, o) {
    const avoid = o && o.avoid, recent = o && o.recent
    const pen = (u) => (avoid && avoid.has(u.sub.toLowerCase()) ? 2 : 0) + (recent && recent.has(u.sub.toLowerCase()) ? 1 : 0)
    return list.slice().sort((a, b) => (a.due ? 0 : 1) - (b.due ? 0 : 1) || String(a.due || '').localeCompare(String(b.due || '')) || pen(a) - pen(b) || (a.src === 'task' ? 0 : 1) - (b.src === 'task' ? 0 : 1) || a.at - b.at)
  }

  /* ---------- pick today's work for one brand ---------- */
  function pick(o) { // o: {need:{post,post_comment,comment,reply}, units, tg, weekLeft}
    const cmin = Math.max(0, +(o.tg && o.tg.cpp_min) || 0), cmax = Math.max(cmin, +(o.tg && o.tg.cpp_max) || cmin)
    // no target for replies: a reply is a comment on an existing post too, so it can fill that line (plain comments first)
    const asCom = !!(o.tg && !o.tg.any_kind && +o.tg.comments > 0 && !(+o.tg.replies > 0))
    const avail = (k) => (asCom && k === 'reply' ? [] : o.units.filter((u) => u.type === k).concat(asCom && k === 'comment' ? o.units.filter((u) => u.type === 'reply') : []))
    const take = { post: [], post_comment: [], comment: [], reply: [] }, short = {}, week = {}
    const posts = avail('post').slice(0, o.need.post || 0)
    let pcPlanned = 0
    posts.forEach((u) => { const cs = u.coms.slice(0, cmax || u.coms.length); u.plannedComs = cs; pcPlanned += cs.length; if (cs.length < cmin) short.post_comment = (short.post_comment || 0) + (cmin - cs.length); take.post.push(u) })
    if ((o.need.post || 0) > posts.length) short.post = o.need.post - posts.length
    const pcNeed = Math.max(0, (o.need.post_comment || 0) - pcPlanned), pcs = avail('post_comment').slice(0, pcNeed)
    take.post_comment = pcs; if (pcNeed > pcs.length) short.post_comment = (short.post_comment || 0) + pcNeed - pcs.length
    if (o.tg && o.tg.any_kind) { // any ready work will do: comments first, then replies, comments under our posts, new posts
      const all = ['comment', 'reply', 'post_comment', 'post'].flatMap(avail), n = o.need.comment || 0
      all.slice(0, n).forEach((u) => { if (u.type === 'post') u.plannedComs = []; take[u.type].push(u) }); if (n > all.length) short.comment = n - all.length
      if (o.weekLeft && (o.weekLeft.comment || 0) > all.length) week.comment = o.weekLeft.comment - all.length
      return { take, short, week }
    }
    ;['comment', 'reply'].forEach((k) => { const a = avail(k).slice(0, o.need[k] || 0); take[k] = a; if ((o.need[k] || 0) > a.length) short[k] = o.need[k] - a.length })
    // for the rest of the week: what is left in the week compared with everything ready
    if (o.weekLeft) {
      const pcAll = avail('post').reduce((a, u) => a + Math.min(u.coms.length, cmax || u.coms.length), 0) + avail('post_comment').length
      const have = { post: avail('post').length, post_comment: pcAll, comment: avail('comment').length, reply: avail('reply').length }
      TYPES.forEach((k) => { const w = (o.weekLeft[k] || 0) - have[k]; if (w > 0) week[k] = w })
    }
    return { take, short, week }
  }

  /* ---------- the day's sequence: mix brands, space every publication, comments after a warm-up ---------- */
  function sequence(o) { // o: {groups:[{brand_id, code, units:[...] }], start(ms), set, recentAuthors}
    const set = settings(o.set), q = {}, out = []
    o.groups.forEach((g) => { q[g.brand_id] = g.units.slice() })
    let t = o.start, last = null, i = 0
    const gapAt = (n) => set.gap_min + (n % (set.gap_max - set.gap_min + 1))
    const place = (it) => { it.pos = out.length + 1; it.at = t; out.push(it); last = it.brand_id; t += gapAt(i++) * MIN }
    let guard = 0
    const fi0 = (b) => { const k = (o.first || []).indexOf(b); return k < 0 ? 99 : k }
    const ring = Object.keys(q).sort((a, b) => fi0(a) - fi0(b) || q[b].length - q[a].length || a.localeCompare(b)); let rr = 0
    // brands take turns in a fixed ring: 1, 2, 3, 4, then 1 again. A post's comments are not put right after it:
    // they wait (at least the warm-up) and go out on that brand's next turns, mixed in with the other brands' work.
    const fq = {}; ring.forEach((b) => { fq[b] = [] })
    const ready = (b) => q[b].length || fq[b].some((f) => f.earliest <= t), has = (b) => q[b].length || fq[b].length
    while (ring.some(has) && guard++ < 5000) {
      let b = null
      for (let k = 0; k < ring.length && !b; k++) { const c = ring[(rr + k) % ring.length]; if (c !== last && ready(c)) b = c }
      if (!b && last && ready(last) && !ring.some((c) => c !== last && has(c) && q[c].length)) b = last // only this brand has work now
      if (!b) { const w = [].concat(...ring.map((c) => fq[c])).map((f) => f.earliest); if (!w.length) break; t = Math.max(t, Math.min(...w)); last = ring.some((c) => c !== last && ready(c)) ? last : null; continue }
      rr = (ring.indexOf(b) + 1) % ring.length
      const fi = fq[b].findIndex((f) => f.earliest <= t)
      if (fi >= 0) { place(fq[b].splice(fi, 1)[0].item); continue }
      const u = q[b].shift()
      const it = { brand_id: b, unit: u, type: u.type, step: u.type === 'post' ? 1 : 0 }
      place(it)
      if (u.type === 'post') (u.plannedComs || []).forEach((c, k) => fq[b].push({ earliest: it.at + set.warm_min * MIN + k * set.gap_min * MIN, item: { brand_id: b, unit: u, com: c, type: 'post_comment', step: 2, parent: it } }))
    }
    // labels: who comments under whose post, on a different account
    out.forEach((it) => {
      if (it.parent) { const sib = out.filter((x) => x.parent === it.parent && x.pos < it.pos).map((x) => x.pos); it.parent_pos = it.parent.pos; it.account = 'use a different account from item ' + it.parent.pos + (sib.length ? ' and item' + (sib.length > 1 ? 's ' : ' ') + sib.join(', ') : '') }
      it.part = Math.floor((it.pos - 1) / set.part) + 1
    })
    return out
  }

  /* ---------- the whole plan for a day ---------- */
  function brandCode(name, taken) {
    const clean = String(name || '').replace(/\(.*?\)/g, ' ').replace(/[^A-Za-z0-9 \-]/g, ' ').trim(), words = clean.split(/[\s\-]+/).filter(Boolean)
    let c = words.length && /^[A-Z0-9]{2,6}$/.test(words[0]) ? words[0] : words.length > 1 ? words.map((w) => w[0]).join('').toUpperCase().slice(0, 4) : (words[0] || 'BR').slice(0, 3).toUpperCase()
    let k = c, n = 2; while (taken && taken.has(k)) k = c + n++
    if (taken) taken.add(k)
    return k
  }
  /* ---------- the owner's choices for one plan: which types, which brands, limits ---------- */
  // c: {types:[..]|null, brands:{id:{types,max,min}}|null, max_brand, max_total, min_brand}
  function choicesOf(c) {
    c = c || {}; const ok = (a) => (Array.isArray(a) ? a.filter((k) => TYPES.includes(k)) : null), num = (v) => (v === '' || v == null || !isFinite(+v) || +v <= 0 ? 0 : Math.round(+v))
    const o = { types: ok(c.types), brands: null, max_brand: num(c.max_brand), max_total: num(c.max_total), min_brand: num(c.min_brand) }
    if (o.types && !o.types.length) o.types = null
    const strs = (a) => (Array.isArray(a) ? a.map(String).filter(Boolean).slice(0, 200) : null)
    if (strs(c.who) && strs(c.who).length) o.who = strs(c.who) // brands chosen by who does the work: me, admins, managers, members, none, or user ids
    if (strs(c.clients) && strs(c.clients).length) o.clients = strs(c.clients) // brands chosen by client
    if ((o.who || o.clients) && c.by) o.by = String(c.by)
    if (o.who || o.clients) { const k = strs(c.known), f = strs(c.fit); if (k) o.known = k.slice(0, 500); if (f) o.fit = f.slice(0, 500) } // brand ids known and fitting when saved
    if (c.brands && typeof c.brands === 'object' && Object.keys(c.brands).length) { o.brands = {}; Object.keys(c.brands).forEach((id) => { const b = c.brands[id] || {}; const t = ok(b.types); o.brands[id] = { types: t && t.length ? t : null, max: num(b.max), min: num(b.min) } }) }
    return o
  }
  /* who does a brand's work. A brand not given to a team member is the admin's own; one open to anyone with the link is nobody's.
     who: me, admins, managers, members, none, open, or user ids; o: {profiles, me (user id)} */
  function whoFits(b, who, o) {
    if (!who || !who.length) return true
    const ps = (o && o.profiles) || [], role = (id) => { const u = ps.find((x) => x.id === id); return (u && u.role) || '' }
    const given = b.access === 'member' && !!b.assignee, open = b.access === 'open', own = !given && !open, r = given ? role(b.assignee) : '', meId = o && o.me
    return who.some((w) => {
      if (w === 'me') return !!meId && ((given && b.assignee === meId) || (own && (/admin/.test(role(meId)) || b.assignee === meId)))
      if (w === 'admins') return own || /admin/.test(r)
      if (w === 'managers') return /manager/.test(r)
      if (w === 'members') return given && !!r && !/admin|manager/.test(r)
      if (w === 'none' || w === '-') return own
      if (w === 'open') return open
      return !open && b.assignee === w
    })
  }
  const pickBrands = (c, o) => ((o && o.brands) || []).filter((b) => whoFits(b, c.who, o) && (!c.clients || !c.clients.length || c.clients.includes(b.client_id || '-')))
  /* brands picked by who does the work and by client are worked out again each time, so newly assigned brands follow.
     "me" is the person who saved the choices (c.by). o: {brands: the ones that can be planned, profiles, me} */
  function resolveChoices(c, o) {
    if (!c || !((c.who && c.who.length) || (c.clients && c.clients.length))) return c
    const adm = ((o && o.profiles) || []).filter((x) => /admin/.test(x.role || '') && (!x.status || x.status === 'active')), me = c.by || (o && o.me) || (adm.length === 1 ? adm[0].id : null)
    if (!me && (c.who || []).includes('me')) return c
    const out = Object.assign({}, c), old = c.brands || {}, now = pickBrands(c, Object.assign({}, o, { me })).map((b) => b.id)
    if (c.known && c.known.length && Object.keys(old).length) {
      // your own ticks win; only brands that are new since you saved (and fit) join, and brands moved away from these people/clients leave
      const known = new Set(c.known), fit = new Set(c.fit || []), nowS = new Set(now); out.brands = {}
      Object.keys(old).forEach((id) => { if (!(fit.has(id) && !nowS.has(id))) out.brands[id] = old[id] })
      now.forEach((id) => { if (!known.has(id) && !out.brands[id]) out.brands[id] = { types: null, max: 0, min: 0 } })
    } else { out.brands = {}; now.forEach((id) => { out.brands[id] = old[id] || { types: null, max: 0, min: 0 } }) }
    if (!Object.keys(out.brands).length) out.brands = { none: { types: null, max: 0, min: 0 } } // nobody fits: plan nothing rather than everything
    return out
  }
  /* the same input without the work that is already in today's plan, so another plan for today finds the rest */
  function withoutUsed(o, items) {
    const ps = new Set(items.map((x) => x.piece_id).filter(Boolean)), ds = new Set(items.map((x) => x.draft_id).filter(Boolean)), posts = new Set()
    ;(o.pieces || []).forEach((p) => { if (p.kind === 'post' && !p.url && ps.has(p.id)) posts.add(p.task_id) }) // its other comments wait until the post is live
    return Object.assign({}, o, { pieces: (o.pieces || []).filter((p) => p.url || !(ps.has(p.id) || posts.has(p.task_id))), drafts: (o.drafts || []).filter((d) => !ds.has(d.id)) })
  }
  const unitN = (u) => 1 + (u.type === 'post' ? (u.plannedComs || []).length : 0)
  function trimTo(list, mx) { // drops work from the end until the count fits; returns how many items went
    let n = list.reduce((a, u) => a + unitN(u), 0), cut = 0
    while (n > mx && list.length) {
      const u = list[list.length - 1], pc = (u.type === 'post' && u.plannedComs) || []
      if (pc.length && n - mx <= pc.length) { const k = n - mx; u.plannedComs = pc.slice(0, pc.length - k); n -= k; cut += k } else { list.pop(); const k = unitN(u); n -= k; cut += k }
    }
    return cut
  }
  function choicesText(c) {
    c = choicesOf(c); const T = (a) => a.map((k) => TNAME[k]).join(', '), out = []
    if (c.types) out.push('only ' + T(c.types))
    if (c.brands) out.push(Object.keys(c.brands).length + ' brand' + (Object.keys(c.brands).length === 1 ? '' : 's') + ' picked')
    if (c.max_brand) out.push('max ' + c.max_brand + ' per brand')
    if (c.min_brand) out.push('at least ' + c.min_brand + ' per brand')
    if (c.max_total) out.push('max ' + c.max_total + ' in total')
    return out.join(', ')
  }
  // "only comments, max 3 per brand, 20 in total, Linguaschools only posts"
  function parseChoices(text, brands) {
    const t = String(text || '').toLowerCase(), o = {}; let m
    const typesIn = (s) => { const a = []; if (/\b(new )?posts?\b(?! comments?)/.test(s) && !/comments? under (our )?posts?/.test(s)) a.push('post'); if (/comments? under (our )?posts?|post comments?/.test(s)) a.push('post_comment'); if (/\bcomments?\b(?! under)/.test(s.replace(/comments? under (our )?posts?|post comments?/g, ''))) a.push('comment'); if (/\brepl(y|ies)\b/.test(s)) a.push('reply'); return a }
    const parts = t.split(/[,;\n]|\band\b(?=\s+(?:max|min|at|only|no more))/)
    parts.forEach((p) => {
      const b = findBrandIn(p, brands)
      if ((m = p.match(/\b(?:max(?:imum)?|at most|no more than|up to)\s+(\d{1,3})\s*(?:items?\s*)?(?:per|a|each|for each)\s+brand/))) { if (b) { o.brands = o.brands || {}; (o.brands[b.id] = o.brands[b.id] || {}).max = +m[1] } else o.max_brand = +m[1]; return }
      if ((m = p.match(/\b(?:min(?:imum)?|at least)\s+(\d{1,3})\s*(?:items?\s*)?(?:per|a|each|for each)\s+brand/))) { o.min_brand = +m[1]; return }
      if ((m = p.match(/\b(?:max(?:imum)?\s+)?(\d{1,3})\s*(?:items?\s*)?(?:in )?total\b/)) || (m = p.match(/\btotal\s+(?:of\s+)?(\d{1,3})/))) { o.max_total = +m[1]; return }
      if (b && /\b(only|just)\b/.test(p)) { const ty = typesIn(p.replace(String(b.name).toLowerCase(), '')); o.brands = o.brands || {}; o.brands[b.id] = Object.assign(o.brands[b.id] || {}, { types: ty.length ? ty : null }); return }
      if (b && /\b(everything|all types?|all work)\b/.test(p)) { o.brands = o.brands || {}; o.brands[b.id] = Object.assign(o.brands[b.id] || {}, { types: null }); return }
      if (/\bonly\b/.test(p) && !b) { const ty = typesIn(p); if (ty.length) o.types = ty }
    })
    if (o.brands) Object.keys(o.brands).forEach((id) => { if ((o.brands[id].max || 0) && o.brands[id].types === undefined) o.brands[id].types = null })
    return o
  }

  function build(o) {
    /* o: {today, now, brands, targets:{brand_id:row}, tasks, pieces, drafts, profiles, set, startAt?}
       returns {day, brands:[week rows], items:[...], short:[...], capacity, plannedTotal, trimmed, learned} */
    const set0 = settings(o.set), now = o.now || Date.now(), today = o.today || dayOf(now, set0.tz_min)
    const RU = applyRules(set0, o.set && o.set.rules, today), set = RU.set, tm = taskMap(o.tasks, o.pieces)
    const L = learn(o.pieces, tm, now, 60), taken = new Set()
    const live = (o.brands || []).filter((b) => b.status === 'live' && !b.paused_at && !b.trashed_at && !b.archived_at)
    const rows = [], groups = [], short = [], left = []
    const CH = choicesOf(resolveChoices(o.choices || set0.plan_choices, { brands: live, profiles: o.profiles, me: o.me })), why = (b, n, of, w) => left.push({ brand_id: b.id, name: b.name, n, of, why: w })
    const recentSubs = {}; (o.pieces || []).forEach((p) => { if (p.url && p.published_at && now - Date.parse(p.published_at) < DAY && tm[p.task_id]) (recentSubs[p.brand_id] = recentSubs[p.brand_id] || new Set()).add(String(tm[p.task_id].sub || '').toLowerCase()) })
    live.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).forEach((b) => {
      const tg = (o.targets || {})[b.id]; const code = (tg && tg.code) || brandCode(b.name, taken); if (tg && tg.code) taken.add(tg.code)
      if (!tg || tg.on === false) { rows.push({ brand: b, code, none: true, status: 'none', reason: b.name + ': no weekly targets yet' }); return }
      const w = brandWeek({ brand: b, target: tg, pieces: o.pieces, tm, today, set, learned: L.brand[b.id] })
      w.code = code; rows.push(w)
      if (RU.x.skip.has(b.id)) { w.skipped = true; w.status = w.status === 'none' ? 'none' : w.status; return }
      if (CH.brands && !CH.brands[b.id]) { w.skipped = true; w.notChosen = true; return }
      const BC = (CH.brands && CH.brands[b.id]) || {}, T = BC.types || CH.types || TYPES
      if (w.ended || (tg.start_on && tg.start_on > today)) return
      const avoid = new Set(Object.values(L.sub).filter((s) => s.brand_id === b.id && s.avoid).map((s) => s.sub).concat(RU.x.avoid.filter((r) => !r.brand_id || r.brand_id === b.id).map((r) => r.sub))), us = order(units({ brandId: b.id, tasks: o.tasks, pieces: o.pieces, drafts: o.drafts, tm }), { avoid, recent: recentSubs[b.id] }).filter((u) => T.includes(u.type)).map((u) => (u.type === 'post' && !T.includes('post_comment') ? Object.assign({}, u, { coms: [] }) : u))
      const need = {}, weekLeft = {}; TYPES.forEach((k) => { need[k] = T.includes(k) ? w.q[k].today : 0; weekLeft[k] = T.includes(k) ? w.q[k].left : 0 })
      const p = pick({ need, units: us, tg, weekLeft })
      if (T.length < TYPES.length) w.types = T
      w.short = p.short; w.weekShort = p.week; w.avoid = [...avoid]
      if (Object.keys(p.short).length || Object.keys(p.week).length) short.push({ brand_id: b.id, name: b.name, code, today: p.short, week: p.week, waiting: ((o.waiting || {})[b.id]) || 0 })
      const chosen = order([].concat(p.take.post, p.take.post_comment, p.take.comment, p.take.reply), { avoid, recent: recentSubs[b.id] })
      const mn = BC.min || CH.min_brand, mx = BC.max || CH.max_brand
      if (mn) { // at least this many: add more ready work, even beyond today's share of the target
        const cmax = Math.max(+(tg && tg.cpp_min) || 0, +(tg && tg.cpp_max) || 0), inn = new Set(chosen)
        for (const u of us) { if (chosen.reduce((a, x) => a + unitN(x), 0) >= mn) break; if (inn.has(u)) continue; if (u.type === 'post') u.plannedComs = T.includes('post_comment') ? u.coms.slice(0, cmax || u.coms.length) : []; chosen.push(u); inn.add(u) }
        const got = chosen.reduce((a, x) => a + unitN(x), 0); if (got < mn) w.minShort = mn - got
      }
      if (mx) { const of = chosen.reduce((a, x) => a + unitN(x), 0), cut = trimTo(chosen, mx); if (cut) why(b, cut, of, 'the max ' + mx + ' per brand') }
      groups.push({ brand_id: b.id, code, units: spreadSubs(chosen) })
    })
    // never plan more than the team can publish
    const cap = capacity(o.pieces, o.profiles, now, set)
    let total = groups.reduce((a, g) => a + g.units.reduce((x, u) => x + 1 + (u.type === 'post' ? (u.plannedComs || []).length : 0), 0), 0), trimmed = 0
    const wanted = total, limit = CH.max_total ? Math.min(cap.total, CH.max_total) : cap.total, byCap = {}, of0 = {}
    groups.forEach((g) => { of0[g.brand_id] = g.units.reduce((a, u) => a + unitN(u), 0) })
    while (total > limit) { // take one unit off the brand with the most work, from the end
      const g = groups.slice().sort((a, b) => b.units.length - a.units.length)[0]; if (!g || !g.units.length) break
      const u = g.units.pop(); const n = unitN(u); total -= n; trimmed += n; byCap[g.brand_id] = (byCap[g.brand_id] || 0) + n
    }
    Object.keys(byCap).forEach((id) => { const b = live.find((x) => x.id === id); if (b) why(b, byCap[id], of0[id], CH.max_total && CH.max_total < cap.total ? 'the max ' + CH.max_total + ' in total' : 'the team publishes about ' + cap.total + ' a day') })
    let start = o.startAt || atTime(today, set.start, set.tz_min)
    if (!o.startAt && now > start) start = Math.ceil((now + 10 * MIN) / (5 * MIN)) * 5 * MIN
    const seq = sequence({ groups, start, set, first: RU.x.first })
    const codes = {}; rows.forEach((r) => { codes[r.brand.id] = r.code })
    const authors = recentAuthors(o.pieces, tm, now)
    const names = {}; rows.forEach((r) => { names[r.brand.id] = r.brand.name })
    let items = seq.map((it) => Object.assign(toItem(it, codes[it.brand_id], authors), { brand_name: names[it.brand_id] || '' }))
    if (RU.x.order && RU.x.order !== 'mix') items = arrange(items, RU.x.order, set)
    items.forEach((it) => { const pr = problems(it); if (pr.length) it.notes = (it.notes ? it.notes + ' ' : '') + 'MISSING: ' + pr.join(', ') + '.' })
    assignParts(items, set)
    { const nc = rows.filter((r) => r.notChosen); if (nc.length) left.push({ brand_id: null, name: nc.length + ' other brand' + (nc.length === 1 ? '' : 's'), n: 0, of: 0, why: 'not in this plan, as you chose (still counted toward their targets)' }) }
    const lm = {}; left.forEach((l) => { const m = lm[l.brand_id]; if (!m) lm[l.brand_id] = Object.assign({}, l); else if (l.n) { m.n += l.n; m.why = m.why + ' and ' + l.why } })
    left.length = 0; Object.values(lm).forEach((l) => left.push(l))
    return { day: today, brands: rows, items, short, capacity: cap, wanted, plannedTotal: items.length, trimmed, left, leftText: left.map(leftLine), choices: CH, choicesText: choicesText(CH), learned: L, set, rules: RU.rules, notes: RU.x.notes.map((r) => (r.brand ? r.brand + ': ' : '') + r.text) }
  }
  function leftLine(l) { return l.n ? l.name + ': ' + l.n + ' of ' + l.of + ' left for tomorrow because of ' + l.why : l.name + ': ' + l.why }
  function spreadSubs(list) { // avoid the same subreddit twice in a row inside one brand
    const out = [], rest = list.slice()
    while (rest.length) { const lastSub = out.length ? out[out.length - 1].sub : null; const i = rest.findIndex((u) => u.sub !== lastSub); out.push(rest.splice(i < 0 ? 0 : i, 1)[0]) }
    return out
  }
  function recentAuthors(pieces, tm, now) {
    const m = {}; (pieces || []).forEach((p) => { if (!p.author || !p.published_at || now - Date.parse(p.published_at) > 2 * DAY) return; const t = tm[p.task_id]; if (!t) return; const k = String(t.sub || '').toLowerCase(); (m[k] = m[k] || new Set()).add(p.author) })
    return m
  }
  function toItem(it, code, authors) {
    const u = it.unit, c = it.com
    const o = { pos: it.pos, part: it.part, at: it.at, brand_id: it.brand_id, code, type: it.type, step: it.step, src: u.src, task_id: u.task_id || null, draft_id: u.draft_id || null, seq: u.seq, kind: u.kind, sub: u.sub,
      piece_id: c ? c.piece_id || null : u.piece_id || null, src_sort: c ? c.sort : 0, title: it.type === 'post' ? u.title : '', body: c ? c.body : u.body, links: c ? c.links || [] : u.links || [], att: c ? c.att || 0 : u.att || 0, media: (c ? c.media : u.media) || {},
      thread: it.type === 'post' ? '' : it.type === 'post_comment' && it.parent ? '' : u.thread || '', post_title: u.postTitle || (c ? u.title : ''), parent_pos: it.parent_pos || null, account: it.account || '', notes: '', reply_to: it.type === 'reply' ? u.reply_to || '' : '' }
    const used = authors[String(u.sub || '').toLowerCase()]
    if (used && used.size && it.type !== 'post_comment') o.notes = 'Accounts used in r/' + u.sub + ' in the last 2 days: ' + [...used].slice(0, 4).join(', ') + '. Prefer another one.'
    return o
  }

  /* ---------- labels and the text to hand out ---------- */
  function taskLabel(it) { return (it.code || '') + ' ' + (it.kind === 'post' || it.type === 'post' || (it.type === 'post_comment' && it.src_sort) ? 'Post' : 'C') + (it.seq ? it.seq : ' (new)') }
  function head(it) { // the item's title line: short and plain; the link goes in the text below, once
    const L = taskLabel(it)
    if (it.type === 'post') return L + ' — STEP 1: NEW POST in r/' + it.sub
    if (it.type === 'post_comment') return it.parent_pos ? L + ' — STEP 2: COMMENT on the post from item ' + it.parent_pos : L + ' — COMMENT under our post'
    if (it.type === 'reply') return L + ' — REPLY to ' + (it.reply_to ? 'u/' + it.reply_to : 'a comment')
    return L + ' — COMMENT on existing thread'
  }
  const shortLink = (u) => String(u || '').replace(/^https?:\/\/(www\.|old\.|new\.)?reddit\.com\//i, '').replace(/\?.*$/, '') || '(thread link missing)'
  /* one item as simple instructions, like talking to the person doing it; follows how Reddit's own screens work */
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's')
  function mediaWords(m) { // "2 images and 1 video"
    const xs = []; if (m.img) xs.push(plural(m.img, 'image')); if (m.vid) xs.push(plural(m.vid, 'video')); if (m.any) xs.push(plural(m.any, 'image/file', 'images/files'))
    return xs.join(' and ')
  }
  /* a link on certain words, written [the words](https://...) in the text: the person types the words, then puts the link on them */
  function anchors(text) {
    const list = []
    const t = String(text || '').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (all, w, u) => { list.push({ w: w.trim(), u }); return w })
    return { text: t, list }
  }
  function itemText(it, tz) {
    const L = [it.pos + '. ' + head(it)], add = (...xs) => { L.push(''); xs.forEach((x) => L.push(x)) }
    const an = anchors(it.body), onWords = new Set(an.list.map((a) => a.u))
    const links = (it.links || []).map((x) => (typeof x === 'string' ? x : x && (x.url || x.u))).filter((u) => u && !onWords.has(u))
    const anchorSteps = (where) => an.list.forEach((a) => add('Put this link on the words "' + a.w + '" in the ' + where + ': highlight them, press the link button, and paste:', a.u))
    const m = Object.assign({}, it.media || {}); if (it.att && !(m.img || m.vid || m.file || m.any)) m.any = it.att
    const hasMedia = !!(m.img || m.vid || m.any), body = an.text.trim(), dl = 'Download ' + ((m.img || 0) + (m.vid || 0) + (m.any || 0) === 1 ? 'it' : 'them') + ' from the task on the brand page first.'
    const linkHow = '(highlight the words and use the link button, or paste the link where it fits)'
    if (it.type === 'post') {
      // Reddit's "Create post" screen: pick the type (Text, Images & Video, Link), then Title, then the body, media or URL
      const kind = hasMedia ? 'Images & Video' : !body && links.length ? 'Link' : 'Text'
      add('Go to this subreddit:', 'Link to subreddit: https://www.reddit.com/r/' + it.sub + '/submit')
      add('Choose the post type: ' + kind)
      add('Title (put this in the Title box):', it.title || '(title missing)')
      if (kind === 'Images & Video') {
        add('Upload the ' + mediaWords(m) + ' attached to this task. ' + dl)
        if (m.img && m.vid) L.push('Reddit takes either images (up to 20, shown as a gallery) or one video in a post, not both: upload the images, and ask the manager about the video.')
        else if (m.vid > 1) L.push('Reddit takes one video per post: upload the first one, and ask the manager about the rest.')
        L.push('If the Images & Video tab is greyed out, this subreddit does not allow them: post it as Text without them and tell the manager.')
        if (body) { add('Body text (put this in the Body text box under the ' + (m.vid && !m.img ? 'video' : 'images') + '):', body); anchorSteps('body text') }
      } else if (kind === 'Link') {
        add('Paste this link in the URL box:', links[0])
        if (VIDEO_LINK.test(links[0])) L.push('Reddit shows the video player from this link.')
      } else { add('Body text (put this in the Body text box):', body || '(body text missing)'); anchorSteps('body text') }
      const more = kind === 'Link' ? links.slice(1) : links
      if (more.length) add('Add ' + (more.length === 1 ? 'this link' : 'these links') + ' in the body text ' + linkHow + ':', ...more)
    } else {
      if (it.type === 'post_comment' && it.parent_pos) add('Go to the post you made in item ' + it.parent_pos + ' (r/' + it.sub + ').', 'Use a different account from the one that made the post' + ((x) => x ? ' and from the one' + (/,/.test(x[1]) ? 's' : '') + ' that commented in item' + (/,/.test(x[1]) ? 's ' : ' ') + x[1] + '.' : '.')(String(it.account || '').match(/ and items? ([\d, ]+)$/)))
      else if (it.type === 'reply' && it.reply_to && !isReplyLink(it.thread)) {
        add('Go to this post:', 'Link to post: ' + (it.thread || '(link missing)'))
        add('Find the comment by u/' + it.reply_to + ' and press Reply under it.', 'Do not write in the main comment box: this is an answer to that person.')
      } else if (it.type === 'reply') add(it.reply_to ? 'Go to this comment by u/' + it.reply_to + ' and press Reply under it:' : 'Go to this comment:', 'Link to comment: ' + (it.thread || '(link missing)'))
      else add(it.type === 'post_comment' ? 'Go to our post:' : 'Go to this post:', 'Link to post: ' + (it.thread || '(link missing)'))
      add(it.type === 'reply' ? 'Then reply with this:' : 'Then leave this comment:', body || '(text missing)')
      anchorSteps(it.type === 'reply' ? 'reply' : 'comment')
      if (links.length) add('Add ' + (links.length === 1 ? 'this link' : 'these links') + ' in the ' + (it.type === 'reply' ? 'reply' : 'comment') + ' ' + linkHow + ':', ...links)
      // Reddit comments take images and GIFs only where the subreddit allows them, and never video files
      if (m.img || m.any) add('Add the ' + mediaWords({ img: m.img, any: m.any }) + ' attached to this task with the image button in the ' + (it.type === 'reply' ? 'reply' : 'comment') + ' box. ' + dl, 'No image button means this subreddit does not allow images in comments: post it without ' + ((m.img || 0) + (m.any || 0) === 1 ? 'the image' : 'them') + '.')
      if (m.vid) add('Reddit comments cannot hold video files: post it without the ' + plural(m.vid, 'video') + ', or ask the manager for a link to paste instead.')
    }
    if (m.file) add('Reddit cannot hold the ' + plural(m.file, 'other file') + ' attached to this task (like a PDF): ask the manager for a link to use instead.')
    if (it.notes) add('Note: ' + it.notes)
    if (it.brand_name) add('Also leave this remark to that profile:', it.brand_name)
    if (it.type === 'post') add('When the post is live, copy its link and save it here.')
    return L.join('\n')
  }
  /* parts: at most set.part items AND at most PART_CHARS characters of text each (a long post moves to the next part) */
  const PART_CHARS = 5900
  function assignParts(items, set) {
    set = settings(set)
    let part = 1, n = 0, len = 120 + (set.notes && set.notes.length ? set.notes.join(" ").length + 60 : 0) + 200 // the PART line, the title and the notes on the first part
    items.forEach((it) => {
      let l = 0; try { l = itemText(it, set.tz_min).length + 2 } catch (e) { l = 600 }
      if (n && (n >= set.part || len + l > PART_CHARS)) { part++; n = 0; len = 120 }
      it.part = part; n++; len += l
    })
    return items
  }
  function planText(items, set, title) {
    set = settings(set)
    const parts = {}; items.forEach((it) => { (parts[it.part] = parts[it.part] || []).push(it) })
    const out = []; if (title) out.push(title, '')
    if (set.notes && set.notes.length) out.push('NOTES FROM ' + String(set.owner || 'Elvis').toUpperCase() + ':', ...set.notes.map((n) => '- ' + n), '')
    Object.keys(parts).sort((a, b) => a - b).forEach((p) => {
      const xs = parts[p]; out.push('PART ' + p + ' — items ' + xs[0].pos + '-' + xs[xs.length - 1].pos + '. ' + set.gap_min + '-' + set.gap_max + ' min gap between each publication.')
      xs.forEach((it) => out.push(itemText(it, set.tz_min), ''))
    })
    return out.join('\n').trim() + '\n'
  }
  const batchOf = (x) => x.batch || 1
  /* the order of a day: each plan's items stay together (first plan first), and a comment always comes after its post */
  function tidy(items) {
    const at = new Map(items.map((x, i) => [x, i])), pos = {}, done = new Set(), wait = new Map(), out = []
    items.forEach((x) => { pos[x.pos] = x })
    const put = (x) => { if (done.has(x)) return; done.add(x); out.push(x); (wait.get(x) || []).forEach(put) }
    items.slice().sort((x, y) => batchOf(x) - batchOf(y) || at.get(x) - at.get(y)).forEach((x) => {
      const par = x.parent_pos ? pos[x.parent_pos] : null
      if (par && par !== x && !done.has(par)) { if (!wait.has(par)) wait.set(par, []); wait.get(par).push(x) } else put(x)
    })
    items.forEach(put)
    items.splice(0, items.length, ...out)
    return items
  }
  /* renumber after a drag, a removal or a swap: positions, parts, times and "item N" references */
  function renumber(items, set, start) {
    set = settings(set)
    const old = {}, floor = {}; items.forEach((it) => { old[it.pos] = it; if (it.at) floor[batchOf(it)] = Math.min(floor[batchOf(it)] || Infinity, it.at) })
    tidy(items)
    let t = start != null ? start : items.length ? Math.min(...items.map((x) => x.at || Infinity)) : 0
    if (!isFinite(t)) t = 0
    items.forEach((it, i) => {
      it.pos = i + 1
      const par = it.parent_pos ? old[it.parent_pos] : null
      if (i && batchOf(it) !== batchOf(items[i - 1])) t = Math.max(t, floor[batchOf(it)] || 0) // a later plan of the day keeps its own start
      t = Math.max(t, it.not_before || 0); delete it.not_before
      if (t && par && par.at && items.includes(par)) t = Math.max(t, par.at + set.warm_min * MIN)
      if (t) { it.at = t; t += (set.gap_min + (i % (set.gap_max - set.gap_min + 1))) * MIN }
    })
    items.forEach((it) => {
      if (it.parent_pos) { const par = old[it.parent_pos]; if (par && items.includes(par)) { it.parent_pos = par.pos; const sib = items.filter((x) => x !== it && x.parent_pos === par.pos && x.pos < it.pos).map((x) => x.pos); it.account = 'use a different account from item ' + par.pos + (sib.length ? ' and item' + (sib.length > 1 ? 's ' : ' ') + sib.join(', ') : '') } else { it.parent_pos = null; it.account = '' } }
    })
    assignParts(items, set)
    return items
  }
  /* items taken out, ready to be brought back: numbers no other item can have, and which post (by id) a comment belongs to */
  function takeOut(items, gone) {
    const pos = new Set(gone.map((x) => x.pos))
    return gone.map((x) => { const o = Object.assign({}, x, { pos: x.pos + 80000 }); if (x.parent_pos) { if (pos.has(x.parent_pos)) o.parent_pos = x.parent_pos + 80000; else { const p = items.find((y) => y.pos === x.parent_pos); o._par = p ? p.id : null; o.parent_pos = null } } return o })
  }
  function bringBack(items, gone, at) {
    const back = gone.map((x) => { const o = Object.assign({}, x); if (o._par) { const p = items.find((y) => y.id === o._par); if (p) o.parent_pos = p.pos } delete o._par; return o })
    const out = items.slice(); out.splice(Math.max(0, Math.min(at, out.length)), 0, ...back); return out
  }
  /* checks a plan keeps the rules: gaps, comments after their post, different accounts */
  function check(items, set) {
    set = settings(set); const bad = []
    const ts = items.map((x) => x.at).filter(Boolean).sort((a, b) => a - b)
    for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] < MIN_GAP * MIN) bad.push('gap under ' + MIN_GAP + ' minutes before ' + hhmm(ts[i], set.tz_min))
    items.forEach((it) => { if (it.parent_pos) { const p = items.find((x) => x.pos === it.parent_pos); if (!p) bad.push('item ' + it.pos + ' points to a missing post'); else if (it.at && p.at && it.at - p.at < set.warm_min * MIN) bad.push('item ' + it.pos + ' comes too soon after its post') } })
    return bad
  }


  /* ---------- arrange a plan a certain way; a post keeps its comments after it ---------- */
  const ARRANGE = { mix: 'Brands mixed', brand: 'Grouped by brand', posts: 'Posts first', comments: 'Comments first', sub: 'By subreddit' }
  function arrange(items, how, set, firstBrand, batch) { // firstBrand: this brand's work goes to the top (optional); batch: only this plan of the day changes (optional)
    const start = items.length ? Math.min(...items.map((x) => x.at || Infinity)) : null, g = {}
    items.forEach((x) => { (g[batchOf(x)] = g[batchOf(x)] || []).push(x) })
    const out = [].concat(...Object.keys(g).sort((a, b) => a - b).map((k) => (batch && +k !== +batch ? g[k] : arrangeOne(g[k], how, firstBrand))))
    return renumber(out, set, start)
  }
  function arrangeOne(items, how, firstBrand) {
    const kids = {}, blocks = []
    items.forEach((it) => { if (it.parent_pos) (kids[it.parent_pos] = kids[it.parent_pos] || []).push(it) })
    items.forEach((it) => { if (!it.parent_pos || !items.some((x) => x.pos === it.parent_pos)) blocks.push({ head: it, kids: (kids[it.pos] || []).slice() }) })
    const isPost = (b) => b.head.type === 'post', key = (b) => String(b.head.code || b.head.brand_id || '')
    let order
    if (how === 'keep') order = blocks.slice()
    else if (how === 'brand') order = blocks.slice().sort((a, b) => key(a).localeCompare(key(b)) || a.head.pos - b.head.pos)
    else if (how === 'posts') order = blocks.slice().sort((a, b) => (isPost(a) ? 0 : 1) - (isPost(b) ? 0 : 1) || a.head.pos - b.head.pos)
    else if (how === 'comments') order = blocks.slice().sort((a, b) => (isPost(a) ? 1 : 0) - (isPost(b) ? 1 : 0) || a.head.pos - b.head.pos)
    else if (how === 'sub') order = blocks.slice().sort((a, b) => String(a.head.sub || '').toLowerCase().localeCompare(String(b.head.sub || '').toLowerCase()) || a.head.pos - b.head.pos)
    else { // mix: brands take turns; a post's comments go out on that brand's next turns, not straight after it
      const q = {}; blocks.forEach((b) => { (q[key(b)] = q[key(b)] || []).push(b) }); order = []
      const ring = Object.keys(q).sort((a, b) => q[b].length - q[a].length || a.localeCompare(b)); let rr = 0, last = null
      const total = items.length; let guard = 0
      while (order.length < total && guard++ < 5000) {
        let k0 = null; for (let k = 0; k < ring.length && k0 == null; k++) { const c = ring[(rr + k) % ring.length]; if (q[c].length && (c !== last || ring.every((x) => x === c || !q[x].length))) k0 = c }
        if (k0 == null) break
        const blk = q[k0].shift(); order.push({ head: blk.head, kids: [] }); if (blk.kids.length) q[k0].unshift(...blk.kids.map((x) => ({ head: x, kids: [] })))
        rr = (ring.indexOf(k0) + 1) % ring.length; last = k0
      }
    }
    if (firstBrand) order = order.filter((b) => b.head.brand_id === firstBrand).concat(order.filter((b) => b.head.brand_id !== firstBrand))
    const out = []
    order.forEach((b) => { out.push(b.head); b.kids.forEach((k) => out.push(k)) })
    return out
  }

  /* "Dripify 20 comments a month", "set AMPM to 3 posts and 2-3 comments per post a week", "Linguaschools 40 comments total until 31 Dec" */
  function parseTarget(text, brands, today) {
    const t = ' ' + String(text || '').toLowerCase().replace(/[,;]/g, ' ') + ' ', out = {}
    const b = findBrandIn(t, brands); if (b) out.brand_id = b.id
    if (/\b(per |a |each |every )?month(ly)?\b/.test(t)) out.period = 'month'
    else if (/\b(in )?total\b|\bcampaign\b|\buntil\b|\bby (mon|tue|wed|thu|fri|sat|sun|\d)/.test(t)) out.period = 'total'
    else if (/\b(per |a |each |every )?week(ly)?\b/.test(t)) out.period = 'week'
    const cpp = t.match(/(\d+)\s*(?:-|to)\s*(\d+)\s*comments?\s*(?:per|under|on each|each)\s*post/) || t.match(/(\d+)\s*comments?\s*(?:per|under|on each|each)\s*post/)
    if (cpp) { out.cpp_min = +cpp[1]; out.cpp_max = +(cpp[2] || cpp[1]) }
    const t2 = cpp ? t.replace(cpp[0], ' ') : t
    const m = (re) => { const x = t2.match(re); return x ? +x[1] : null }
    const posts = m(/(\d+)\s*(?:new\s*)?posts?\b/), com = m(/(\d+)\s*(?:thread\s*)?comments?\b/), rep = m(/(\d+)\s*repl(?:y|ies)\b/)
    if (posts != null) out.posts = posts; if (com != null) out.comments = com; if (rep != null) out.replies = rep
    const until = t.match(/\b(?:until|till|to|by|ends?(?: on)?)\s+(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]{3,9}|[a-z]{3,9}\s+\d{1,2})\b/)
    if (until) { const d = dayFromWords(until[1], today); if (d) out.end_on = d }
    const buf = m(/buffer\s*(\d+)/) ?? m(/(\d+)\s*%\s*buffer/); if (buf != null) out.buffer = buf
    if (/\b(stop|pause|turn off|don'?t plan)\b/.test(t)) out.on = false
    return out
  }
  function dayFromWords(w, today) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return w
    const M = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
    const x = w.match(/(\d{1,2})\s+([a-z]{3})/) || (w.match(/([a-z]{3})[a-z]*\s+(\d{1,2})/) || []).slice(0, 3).reverse()
    if (!x || !x[1]) return null
    const d = +x[1], mo = M.indexOf(String(x[2]).slice(0, 3)); if (mo < 0 || d < 1 || d > 31) return null
    let y = +today.slice(0, 4); let s = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'); if (s < today) s = (y + 1) + s.slice(4)
    return s
  }
  function targetText(t) {
    if (!t) return 'no targets'
    const per = { week: 'a week', month: 'a month', total: 'in total' }[t.period || 'week'], bits = []
    if (t.posts) bits.push(t.posts + ' new post' + (t.posts == 1 ? '' : 's') + (t.cpp_max ? ' with ' + (t.cpp_min === t.cpp_max ? t.cpp_min : (t.cpp_min || 0) + '-' + t.cpp_max) + (t.cpp_max == 1 ? ' comment' : ' comments') + ' under each' : ''))
    if (t.comments) bits.push(t.comments + (t.any_kind ? ' posts or comments, any kind' : ' comments on existing threads')); if (t.replies) bits.push(t.replies + ' replies')
    return (bits.length ? bits.join(', ') : 'nothing') + ' ' + per + (t.period === 'total' && t.end_on ? ' (' + (t.start_on || 'from now') + ' to ' + t.end_on + ')' : t.period === 'total' ? ' until it is done' : '') + (t.on === false ? ' (planning off)' : '')
  }

  /* ---------- the day's live state of each planned item ---------- */
  function itemState(it, piecesById) {
    const p = it.piece_id && piecesById[it.piece_id]
    if (it.status === 'moved' || it.status === 'dropped') return it.status
    if (!p) return it.status || 'planned'
    const s = stateOf(p)
    if (s === 'todo') return p.fix_at ? 'fix' : (it.status === 'planned' || it.status === 'pushed' ? it.status : 'pushed') // undone elsewhere: open again
    return s === 'pending' ? 'published' : s === 'deleted' ? 'deleted' : 'live'
  }
  /* the big reminder: stays until pushed; a snooze lasts at most 1 hour */
  function needsPopup(plan, now) {
    if (!plan || plan.status !== 'ready' || !(plan.n_items > 0)) return false
    const sn = plan.snooze_until ? Date.parse(plan.snooze_until) : 0
    return !(sn && sn > now)
  }
  const snoozeUntil = (now, mins) => new Date(now + Math.min(60, Math.max(5, +mins || 60)) * MIN).toISOString()

  /* ---------- alerts (a few a day at most; the server logs which ones went out today) ---------- */
  function alerts(r, o) { // r: build() result; o: {plan, now}
    const out = [], set = settings(r.set)
    const nB = new Set(r.items.map((x) => x.brand_id)).size
    if (r.items.length && (!o || !o.plan || o.plan.status === 'ready')) out.push({ key: 'acc_push', level: 'warning', title: "Today's work is ready: " + r.items.length + ' item' + (r.items.length === 1 ? '' : 's') + ' across ' + nB + ' brand' + (nB === 1 ? '' : 's') + '. Push it to the team.', detail: 'Open Accountability partner, check the plan, then press "I\'ve pushed today\'s work".' })
    r.short.forEach((s) => {
      const parts = Object.keys(s.today).map((k) => s.today[k] + ' more ' + TNAME[k] + ' for today'), wk = Object.keys(s.week).map((k) => s.week[k] + ' ' + TNAME[k]), wkT = wk.length ? (parts.length ? 'in total ' : '') + wk.join(', ') + ' for the rest of this week' : ''
      if (parts.length || wk.length) out.push({ key: 'acc_short_' + s.brand_id, level: parts.length ? 'problem' : 'warning', title: 'Add more tasks for ' + s.name, detail: (set.owner || 'Elvis') + ', ' + s.name + ' needs ' + [parts.join(', '), wkT].filter(Boolean).join(' and ') + '. Add them (Find posts → Write a batch) or import them, then approve the drafts.' + (s.waiting ? ' ' + s.waiting + ' draft' + (s.waiting === 1 ? ' is' : 's are') + ' waiting for approval in Reddit work.' : '') })
    })
    redoAlerts(r.brands).forEach((a) => out.push(a))
    r.brands.filter((b) => b.status === 'red').forEach((b) => out.push({ key: 'acc_behind_' + b.brand.id, level: 'problem', title: "We're behind on " + b.brand.name, detail: b.reason }))
    Object.values(r.learned.sub).filter((s) => s.recent >= 3 && s.recentRemoved >= 3 && s.recentRemoved / s.recent >= 0.4).forEach((s) => { const bn = (r.brands.find((b) => b.brand.id === s.brand_id) || { brand: { name: '' } }).brand.name; out.push({ key: 'acc_rm_' + s.brand_id + '_' + s.sub, level: 'warning', title: 'Too many removals in r/' + s.sub, detail: s.recentRemoved + ' of ' + s.recent + ' ' + (bn ? bn + ' ' : '') + 'items there were removed in the last 7 days. The plan puts this subreddit last; consider avoiding it.' }) })
    if (r.trimmed) out.push({ key: 'acc_capacity_over', level: 'warning', title: 'More work than the team can publish today', detail: 'The plan wanted ' + r.wanted + ' items but the team publishes about ' + r.capacity.total + ' a day, so ' + r.trimmed + ' were left for later. Add people or lower targets.' })
    const liveB = r.brands.filter((b) => !b.none).length
    if (liveB && r.capacity.total >= 2 * Math.max(1, r.wanted) && r.capacity.total - r.wanted >= 10) out.push({ key: 'acc_capacity_free', level: 'info', title: 'Not enough brands live: we have capacity for more', detail: 'The team can publish about ' + r.capacity.total + ' items a day; today\'s plan has ' + r.wanted + '.' })
    return out
  }
  function evening(items, piecesById, weekRows) {
    const st = items.map((it) => itemState(it, piecesById)), c = (k) => st.filter((s) => s === k).length
    const open = items.filter((it, i) => ['planned', 'pushed'].includes(st[i]))
    const wk = (weekRows || []).filter((b) => !b.none).map((b) => b.reason)
    return { live: c('live'), published: c('published'), deleted: c('deleted'), open: open.length, openIds: open.map((x) => x.id).filter(Boolean),
      text: 'Today: ' + c('live') + ' live, ' + c('published') + ' being confirmed, ' + c('deleted') + ' deleted, ' + open.length + ' still open (moved to tomorrow).' + (wk.length ? ' Week: ' + wk.join('; ') + '.' : '') }
  }

  /* ---------- every kind of task: what is missing before it can be published ---------- */
  function problems(it) {
    const out = [], link = String(it.thread || '')
    if (it.type === 'post') { if (!it.sub) out.push('no subreddit'); if (!String(it.title || '').trim()) out.push('no post title'); if (!String(it.body || '').trim() && !it.att && !(it.links || []).length) out.push('no post text') }
    else {
      if (!String(it.body || '').trim()) out.push('no comment text')
      if ((it.type === 'comment' || it.type === 'reply') && !/reddit\.com\/|redd\.it\//i.test(link)) out.push('no Reddit link to comment under')
      if (it.type === 'post_comment' && !it.parent_pos && !link) out.push('the post it goes under has no link yet')
    }
    return out
  }

  /* ---------- the day's progress, and what needs action now ---------- */
  function progress(items, piecesById, now, set) {
    set = settings(set); const late = [], gone = [], c = { total: items.length, live: 0, published: 0, deleted: 0, open: 0, moved: 0 }, byB = {}
    items.forEach((it) => {
      const s = itemState(it, piecesById), b = (byB[it.brand_id] = byB[it.brand_id] || { total: 0, live: 0, published: 0, deleted: 0, open: 0 })
      b.total++
      if (s === 'live') { c.live++; b.live++ } else if (s === 'published') { c.published++; b.published++ } else if (s === 'deleted') { c.deleted++; b.deleted++; gone.push(it) } else if (s === 'moved') c.moved++
      else { c.open++; b.open++; if (it.at && now - it.at > 30 * MIN) late.push(it) }
    })
    c.pct = c.total ? Math.round(((c.live + c.published) / c.total) * 100) : 0
    return Object.assign(c, { late, gone, byBrand: byB })
  }
  function actNow(o) { // o: {plan, items, prog, res, now, set}
    const out = [], set = settings(o.set), p = o.plan
    if (p && p.status === 'ready' && o.items.length) out.push({ level: 'problem', text: "Push today's work: " + o.items.length + ' items are waiting. Share the plan with the team, then press "I\'ve pushed today\'s work".' })
    if (!p && o.res && o.res.items.length) out.push({ level: 'problem', text: "Today's plan is not made yet. Press \"Make today's plan\"." })
    if (o.prog && o.prog.late.length) out.push({ level: 'problem', text: o.prog.late.length + ' item' + (o.prog.late.length === 1 ? ' is' : 's are') + ' late (planned more than 30 minutes ago, no link yet): ' + o.prog.late.slice(0, 8).map((x) => '#' + x.pos + ' ' + (x.code || '') + ' at ' + hhmm(x.at, set.tz_min)).join(', ') + '. Ask the team to publish and add the links.' })
    if (o.prog && o.prog.gone.length) out.push({ level: 'warning', text: o.prog.gone.length + ' item' + (o.prog.gone.length === 1 ? ' was' : 's were') + ' deleted today: ' + o.prog.gone.slice(0, 8).map((x) => '#' + x.pos).join(', ') + '. They do not count; their slots go back into the plan (the buffer covers them).' })
    const bad = o.items.map((it) => ({ it, p: problems(it) })).filter((x) => x.p.length)
    if (bad.length) out.push({ level: 'problem', text: 'Fix before publishing: ' + bad.slice(0, 8).map((x) => '#' + x.it.pos + ' (' + x.p.join(', ') + ')').join('; ') + '. Edit the task on its brand page, or Swap it.' })
    return out
  }

  /* ---------- week by week (Monday to Sunday by default) and the past 7 days ---------- */
  function countRange(pieces, tm, brandId, from, to, tg) { // [from, to) real times
    const c = {}; TYPES.forEach((k) => { c[k] = { live: 0, pending: 0, deleted: 0 } })
    ;(pieces || []).forEach((p) => {
      if ((brandId && p.brand_id !== brandId) || !p.url || !p.published_at) return; const t = tm[p.task_id]; if (!t || t.trashed_at) return
      const at = Date.parse(p.published_at); if (at < from || at >= to) return
      const s = stateIn(p, t); c[typeFor(p, t, tg)][s === 'live' ? 'live' : s === 'deleted' ? 'deleted' : 'pending']++
    })
    const tot = { live: 0, pending: 0, deleted: 0 }; TYPES.forEach((k) => { tot.live += c[k].live; tot.pending += c[k].pending; tot.deleted += c[k].deleted })
    return Object.assign(c, { total: tot })
  }
  const past7 = (pieces, tm, brandId, now) => countRange(pieces, tm, brandId, now - 7 * DAY, now + 1)
  function weeksBack(pieces, tm, brandId, tg, today, n, set) {
    set = settings(set); const ws = tg && tg.week_start != null ? +tg.week_start : set.week_start, T = targetsOf(tg), out = []
    let w = weekOf(today, ws)
    for (let i = 0; i < (n || 8); i++) {
      const c = countRange(pieces, tm, brandId, dayMs(w.start, set.tz_min), dayMs(w.end, set.tz_min), tg)
      const S = tg ? targetShare(tg, w.start, w.end, set) : T, target = TYPES.reduce((a, k) => a + S[k], 0), met = target ? TYPES.every((k) => c[k].live >= S[k]) : null
      out.push({ start: w.start, end: addDays(w.end, -1), current: i === 0, c, target, live: c.total.live, deleted: c.total.deleted, pending: c.total.pending, met })
      w = { start: addDays(w.start, -7), end: w.start }
    }
    return out
  }

  /* ---------- the weekly report: target vs live per brand, with every link (Monday to Sunday by default) ---------- */
  function weekReport(o) { // o: {weekStart (day), brands, targets:{id:row}, tasks, pieces, set, withDeleted, brandId}
    const set = settings(o.set), tm = taskMap(o.tasks, o.pieces), from = dayMs(o.weekStart, set.tz_min), to = dayMs(addDays(o.weekStart, 7), set.tz_min)
    const brands = (o.brands || []).filter((b) => !o.brandId || b.id === o.brandId)
    const out = brands.map((b) => {
      const tg = (o.targets || {})[b.id], T = tg ? targetShare(tg, o.weekStart, addDays(o.weekStart, 7), set) : targetsOf(null), c = countRange(o.pieces, tm, b.id, from, to, tg)
      const items = (o.pieces || []).filter((p) => p.brand_id === b.id && p.url && p.published_at && tm[p.task_id] && !tm[p.task_id].trashed_at && Date.parse(p.published_at) >= from && Date.parse(p.published_at) < to)
        .map((p) => { const t = tm[p.task_id], st = stateOf(p); return { type: typeOf(p, t), state: st, sub: subOf(t.sub) || (String(p.url).match(/\/r\/([^/]+)/i) || [])[1] || '', url: p.url, title: p.ptitle || p.title || '', text: p.body || p.snip || '', at: Date.parse(p.published_at), seq: t.seq || null, kind: t.kind } })
        .filter((x) => x.state === 'live' || (o.withDeleted && x.state === 'deleted') || x.state === 'pending')
        .sort((a, b) => a.at - b.at)
      const types = TYPES.filter((k) => T[k] || c[k].live || c[k].deleted).map((k) => ({ type: k, name: nameFor(k, tg), target: T[k], live: c[k].live, pending: c[k].pending, deleted: c[k].deleted, met: T[k] ? c[k].live >= T[k] : null }))
      const target = TYPES.reduce((a, k) => a + T[k], 0), met = target ? TYPES.every((k) => c[k].live >= T[k]) : null
      return { id: b.id, name: b.name, code: (tg && tg.code) || '', target, live: c.total.live, pending: c.total.pending, deleted: c.total.deleted, met, types, items }
    }).filter((x) => x.target || x.items.length)
    const sum = (k) => out.reduce((a, x) => a + x[k], 0)
    return { week: { start: o.weekStart, end: addDays(o.weekStart, 6) }, brands: out, target: sum('target'), live: sum('live'), pending: sum('pending'), deleted: sum('deleted'), met: out.filter((x) => x.met).length, withTargets: out.filter((x) => x.target).length }
  }
  function reportText(r, tz) {
    const L = ['WEEKLY REPORT — ' + r.week.start + ' to ' + r.week.end + ' (Monday to Sunday)', (r.brands.length === 1 ? r.brands[0].name : 'All brands') + ': ' + r.live + ' live of ' + r.target + ' target' + (r.pending ? ', ' + r.pending + ' being confirmed' : '') + (r.deleted ? ', ' + r.deleted + ' deleted' : '') + '. Targets met: ' + r.met + ' of ' + r.withTargets + ' brands.', '']
    r.brands.forEach((b) => {
      L.push('== ' + b.name + ' — ' + (b.met === true ? 'TARGET MET' : b.met === false ? 'target not met' : 'no target') + ' (' + b.live + ' live of ' + b.target + ')')
      b.types.forEach((t) => L.push('   ' + t.name + ': ' + t.live + ' live of ' + t.target + (t.pending ? ', ' + t.pending + ' being confirmed' : '') + (t.deleted ? ', ' + t.deleted + ' deleted' : '')))
      b.items.forEach((x, i) => L.push('   ' + (i + 1) + '. ' + dayOf(x.at, tz) + ' · ' + TONE[x.type] + ' · r/' + x.sub + ' · ' + (x.state === 'live' ? 'LIVE' : x.state === 'deleted' ? 'DELETED' : 'being confirmed') + (x.title ? ' · ' + x.title : '') + '\n      ' + x.url))
      L.push('')
    })
    return L.join('\n')
  }
  /* brands that reached their weekly target (for the "report ready" alert) */
  const metBrands = (weekRows) => (weekRows || []).filter((b) => !b.none && b.q && TYPES.some((k) => b.q[k].target) && TYPES.every((k) => b.q[k].live >= b.q[k].target))

  /* ---------- "Tell the planner": plain requests become rules (free, no AI) ----------
     skip <brand> [today|until <date>|tomorrow] · <brand> first · max <n> items [a day|today] · start at 10:00 · gap 15-18 min
     avoid r/<sub> [for <brand>] · warm-up 15 min · anything else is kept as a note printed at the top of the plan */
  const WD = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }
  function untilOf(t, today) {
    if (/\btoday\b/.test(t)) return today
    if (/\btomorrow\b/.test(t)) return addDays(today, 1)
    if (/\bthis week\b/.test(t)) { const w = weekOf(today, 1); return addDays(w.end, -1) }
    const m = t.match(/\buntil\s+(\d{4}-\d{2}-\d{2})/); if (m) return m[1]
    const w = t.match(/\buntil\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)/); if (w) { let d = today; for (let i = 0; i < 7; i++) { d = addDays(d, 1); if (dow(d) === WD[w[1]]) return d } }
    return null
  }
  function findBrandIn(t, brands) {
    const n = (x) => String(x || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(), T = ' ' + n(t) + ' '
    let best = null; (brands || []).forEach((b) => { const k = n(b.name), c = b.code ? n(b.code) : ''; const hit = (k && T.includes(' ' + k + ' ')) || (k.split(' ')[0].length > 3 && T.includes(' ' + k.split(' ')[0] + ' ')) || (c && T.includes(' ' + c + ' ')); if (hit && (!best || k.length > n(best.name).length)) best = b })
    return best
  }
  function parseRule(text, brands, today) {
    const raw = String(text || '').trim(), t = raw.toLowerCase(); if (!raw) return null
    const b = findBrandIn(raw, brands), until = untilOf(t, today), base = { text: raw, until, at: today }
    let m
    if (/\bgroup(ed)? by brand\b|\bbrand by brand\b|\bone brand at a time\b/.test(t)) return Object.assign(base, { kind: 'order', how: 'brand' })
    if (/\bposts? first\b/.test(t)) return Object.assign(base, { kind: 'order', how: 'posts' })
    if (/\bcomments? first\b|\bposts? last\b/.test(t)) return Object.assign(base, { kind: 'order', how: 'comments' })
    if (/\b(by|group(ed)? by) subreddits?\b/.test(t)) return Object.assign(base, { kind: 'order', how: 'sub' })
    if (/\b(mix|mixed) (the )?brands\b/.test(t)) return Object.assign(base, { kind: 'order', how: 'mix' })
    if (/\b(skip|no work for|leave out|don'?t plan|do not plan|pause)\b/.test(t) && b) return Object.assign(base, { kind: 'skip', brand_id: b.id, brand: b.name })
    if (/\b(first|top|priority|before the others|start with)\b/.test(t) && b) return Object.assign(base, { kind: 'first', brand_id: b.id, brand: b.name })
    if ((m = t.match(/\b(?:max(?:imum)?|only|at most|no more than|cap(?: at)?)\s+(\d{1,3})\s*(?:items?|pieces?|publications?|tasks?)?/))) return Object.assign(base, { kind: 'cap', n: Math.max(1, +m[1]) })
    if ((m = t.match(/\bstart(?:s|ing)?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/))) { let h = +m[1]; if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0; if (h < 24) return Object.assign(base, { kind: 'start', time: String(h).padStart(2, '0') + ':' + (m[2] || '00') }) }
    if ((m = t.match(/\bwarm[- ]?up\s+(?:of\s+)?(\d{1,3})(?:\s*(?:-|to)\s*(\d{1,3}))?/))) return Object.assign(base, { kind: 'warm', min: Math.max(MIN_GAP, +m[1]), max: Math.max(MIN_GAP, +(m[2] || m[1])) })
    if ((m = t.match(/\bgaps?\s+(?:of\s+)?(\d{1,3})(?:\s*(?:-|to)\s*(\d{1,3}))?/))) return Object.assign(base, { kind: 'gap', min: Math.max(MIN_GAP, +m[1]), max: Math.max(MIN_GAP, +(m[2] || m[1])) })
    if ((m = raw.match(/\b(?:avoid|skip|no more|stay out of|stop posting in)\s+\/?r\/([A-Za-z0-9_]+)/i))) return Object.assign(base, { kind: 'avoid', sub: m[1].toLowerCase(), brand_id: b ? b.id : null, brand: b ? b.name : '' })
    return Object.assign(base, { kind: 'note', brand_id: b ? b.id : null, brand: b ? b.name : '' })
  }
  const activeRules = (rules, today) => (rules || []).filter((r) => r && !r.off && (!r.until || r.until >= today))
  function ruleText(r) {
    const u = r.until ? (r.until === r.at ? ' (today only)' : ' (until ' + r.until + ')') : ''
    return ({ skip: 'Skip ' + r.brand, first: r.brand + ' goes first', cap: 'At most ' + r.n + ' items a day', start: 'Start at ' + r.time, gap: 'Gap ' + r.min + '-' + Math.max(r.min, r.max) + ' min', warm: 'Warm-up ' + r.min + '-' + Math.max(r.min, r.max) + ' min', avoid: 'Avoid r/' + r.sub + (r.brand ? ' for ' + r.brand : ''), note: 'Note' + (r.brand ? ' for ' + r.brand : '') + ': ' + r.text, order: 'Order: ' + (ARRANGE[r.how] || r.how) })[r.kind] + u
  }
  function applyRules(set, rules, today) {
    const R = activeRules(rules, today), o = Object.assign({}, set), x = { skip: new Set(), first: [], avoid: [], notes: [] }
    R.forEach((r) => {
      if (r.kind === 'skip') x.skip.add(r.brand_id)
      else if (r.kind === 'first') x.first.push(r.brand_id)
      else if (r.kind === 'cap') o.team_cap = o.team_cap ? Math.min(o.team_cap, r.n) : r.n
      else if (r.kind === 'start') o.start = r.time
      else if (r.kind === 'gap') { o.gap_min = r.min; o.gap_max = Math.max(r.min, r.max) }
      else if (r.kind === 'warm') { o.warm_min = r.min; o.warm_max = Math.max(r.min, r.max) }
      else if (r.kind === 'avoid') x.avoid.push(r)
      else if (r.kind === 'note') x.notes.push(r)
      else if (r.kind === 'order') x.order = r.how
    })
    return { set: settings(o), x, rules: R }
  }

  /* what is kept with a saved plan: each brand's week, the shortfalls and the team's capacity */
  function summary(res) {
    const qq = (q) => { if (!q) return null; const o = {}; TYPES.forEach((k) => { const v = q[k]; o[k] = { target: v.target, bt: v.bt, live: v.live, pending: v.pending, deleted: v.deleted, left: v.left, today: v.today, extra: v.extra, behind: v.behind, daysLeft: v.daysLeft, base: v.base } }); return o }
    return { brands: res.brands.map((b) => ({ id: b.brand.id, name: b.brand.name, code: b.code, status: b.status, reason: b.reason, none: !!b.none, buffer: b.buffer, short: b.short || {}, weekShort: b.weekShort || {}, avoid: b.avoid || [], week: b.week || null, q: qq(b.q) })),
      short: res.short, capacity: { total: res.capacity.total, learned: res.capacity.learned, manual: res.capacity.manual, rows: res.capacity.rows }, wanted: res.wanted, trimmed: res.trimmed, left: res.left || [], leftText: res.leftText || [], choices: res.choicesText || '', notes: res.notes || [], rules: (res.rules || []).map(ruleText) }
  }

  const ACC = { parseTarget, dayFromWords, targetText, ARRANGE, arrange, periodOf, targetShare, PNAME, MONTHS, weekReport, reportText, metBrands, problems, progress, actNow, countRange, past7, weeksBack, parseRule, activeRules, ruleText, applyRules, findBrandIn, summary, choicesOf, choicesText, parseChoices, trimTo, leftLine, TYPES, TNAME, TONE, DEF, MIN_GAP, assignParts, PART_CHARS, settings, dayOf, dayMs, addDays, dow, atTime, hhmm, weekOf, workDays, isReplyLink, typeOf, typeFor, nameFor, redoOf, redoLines, redoAlerts, stateOf, taskMap, weekCount, targetsOf, quota, brandWeek, bufferFor, statusOf,
    learn, capacity, units, mediaOf, anchors, order, pick, sequence, brandCode, build, spreadSubs, whoFits, pickBrands, resolveChoices, withoutUsed, takeOut, bringBack, toItem, taskLabel, head, itemText, planText, renumber, check, itemState, needsPopup, snoozeUntil, alerts, evening, comsOf }
  root.ACC = ACC
  if (typeof module !== 'undefined' && module.exports) module.exports = ACC
})(typeof window !== 'undefined' ? window : globalThis)
