/* Report reader: reads a free-form "what was done" report (chat messages, tables, bullet lists, Word/PDF text,
   messy notes) and works out, for each plan item it mentions, what happened: published (with its link),
   deleted, has an issue, skipped or pending. It only touches the items the report clearly talks about.
   Pure functions: works in the browser (window.RREAD) and in node (module.exports) for tests.

   items: [{ key, pos, label, type, sub, title, thread, parentPos, postUrl, hasLink }]
     label  = the item's code as the plan shows it, e.g. "VRE C10", "LS Post8", "AGE Post1"
   read(text, items) -> { rows: [{ key, pos, label, status, url, note, why, sure }], loose: [{ url, line }], lines } */
(function (root) {
  'use strict'

  /* ---------- words ---------- */
  // phrases are tried first (longest first); each maps to a status
  const PHR = [
    // deleted
    ['removed by (?:the )?(?:mods?|moderators?|reddit|automod(?:erator)?|admins?|spam filters?|filters?)', 'deleted'],
    ['(?:got|was|were|been|is|are|now|has been|have been|later|then|already) (?:removed|deleted|taken down|nuked|filtered)', 'deleted'],
    ['taken down', 'deleted'], ['shadow ?-?bann?ed', 'deleted'], ['shadow ?-?ban', 'deleted'], ['spam ?-?filter(?:ed)?', 'deleted'],
    ['auto ?-?mod(?:erator)? (?:removed|deleted|took)', 'deleted'], ['\\[removed\\]', 'deleted'], ['\\[deleted\\]', 'deleted'],
    ['no longer (?:visible|live|up|there|showing)', 'deleted'], ['not (?:visible|showing)(?: anymore| any more)?', 'deleted'],
    ['disappeared', 'deleted'], ['removal', 'deleted'], ['removed', 'deleted'], ['deleted', 'deleted'], ['nuked', 'deleted'], ['gone', 'deleted'],
    // skipped
    ['not (?:posted|published|done|submitted|made)', 'skipped'], ["didn'?t (?:post|publish|do|submit)", 'skipped'], ['did not (?:post|publish|do|submit)', 'skipped'],
    ['skipped', 'skipped'], ['skipping', 'skipped'], ['skip', 'skipped'], ['postponed', 'skipped'], ['deferred', 'skipped'], ['dropped', 'skipped'],
    ['cancell?ed', 'skipped'], ['left out', 'skipped'], ['not attempted', 'skipped'], ['n/?a\\b', 'skipped'],
    // pending (before "issue" so "awaiting mod approval" is pending)
    ['awaiting (?:mod(?:erator)? )?approval', 'pending'], ['waiting (?:for|on) (?:mod(?:erator)? )?approval', 'pending'], ['pending', 'pending'],
    ['in (?:the )?(?:mod )?queue', 'pending'], ['under review', 'pending'], ['in review', 'pending'], ['scheduled', 'pending'], ['queued', 'pending'],
    ['will (?:post|publish|do) (?:it )?(?:later|tomorrow)', 'pending'], ['not yet', 'pending'],
    // issue
    ['needs? (?:changes?|edits?|editing|a rewrite|rewriting|fixing|work|improvement)', 'issue'], ['(?:could ?not|couldn\'?t|can\'?t|cannot|unable to|failed to|wasn\'?t able to) (?:post|publish|comment|submit|reply|be posted)', 'issue'],
    ['not allowed', 'issue'], ['karma (?:requirement|too low|limit|minimum)', 'issue'], ['(?:low|not enough) karma', 'issue'], ['account (?:too new|age)', 'issue'],
    ['(?:thread|post) (?:is |was )?(?:locked|archived)', 'issue'], ['locked', 'issue'], ['archived thread', 'issue'],
    ['rate ?-?limit(?:ed)?', 'issue'], ['captcha', 'issue'], ['flair required', 'issue'], ['requires? (?:a )?flair', 'issue'],
    ['blocked', 'issue'], ['failed', 'issue'], ['failure', 'issue'], ['error', 'issue'], ['rejected', 'issue'], ['restricted', 'issue'], ['banned', 'issue'],
    ['rewrite', 'issue'], ['issue', 'issue'], ['problem', 'issue'], ['flagged', 'issue'], ['broken', 'issue'], ['wrong (?:sub(?:reddit)?|link|account|text)', 'issue'],
    // live
    ['went live', 'live'], ['is live', 'live'], ['are live', 'live'], ['still live', 'live'], ['still up', 'live'], ['is up', 'live'], ['live', 'live'],
    ['published', 'live'], ['posted', 'live'], ['submitted', 'live'], ['commented', 'live'], ['replied', 'live'], ['done', 'live'], ['completed', 'live'],
    ['success(?:ful(?:ly)?)?', 'live'], ['permanent', 'live'], ['visible', 'live'], ['approved', 'live'],
  ].map(([p, s]) => ({ re: new RegExp('(?<![a-z])' + p + '(?![a-z])', 'gi'), s }))
  const EMO = [[/[✅✔☑🟢🎉]/u, 'live'], [/[⏭⏩]/u, 'skipped'], [/[⏳🕒⌛🟡]/u, 'pending'], [/[🗑🚮]/u, 'deleted'], [/[⚠🚧🔴⛔🚫❗]/u, 'issue'], [/[❌✖✗]/u, 'issue']]
  const NEG = /(?:^|\s)(?:not|no|never|nothing|none|without|isn'?t|wasn'?t|weren'?t|aren'?t|hasn'?t|haven'?t|didn'?t|n'?t)\s+(?:[a-z']+\s+)?$/i
  const RANK = { deleted: 5, issue: 4, live: 3, skipped: 2, pending: 1 }

  /* ---------- helpers ---------- */
  const clean = (t) => String(t || '').replace(/\r/g, '').replace(/[   ]/g, ' ').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—―]/g, ' — ').replace(/…/g, '...')
  const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 }
  const NWR = '(?:' + Object.keys(NW).join('|') + ')'
  const wordNums = (t) => t.replace(new RegExp('\\b(items?|tasks?|numbers?)\\s+(' + NWR + '(?:\\s*(?:,|and|&|or)\\s*' + NWR + ')*)\\b', 'gi'), (m, a, b) => a + ' ' + b.replace(new RegExp(NWR, 'gi'), (w) => NW[w.toLowerCase()]))
  const URL_RE = /https?:\/\/[^\s<>"'`)\]|]+/gi
  const fullLink = (u) => {
    u = String(u || '').replace(/[.,;:!?)\]}>'"`]+$/, '')
    u = u.replace(/^https?:\/\/(?:old\.|new\.|m\.|np\.|i\.)?reddit\.com/i, 'https://www.reddit.com')
    return u
  }
  const isReddit = (u) => /(?:reddit\.com\/r\/|redd\.it\/|reddit\.com\/comments\/)/i.test(u)
  const postIdOf = (u) => ((String(u || '').match(/\/comments\/([a-z0-9]+)/i) || [])[1] || '').toLowerCase()
  const subOf = (u) => ((String(u || '').match(/\/r\/([^/\s]+)/i) || [])[1] || '').toLowerCase()
  const isCommentLink = (u) => /\/comments\/[a-z0-9]+\/[^/]*\/[a-z0-9]{5,}\/?(?:[?#]|$)/i.test(u) || /\/comment\/[a-z0-9]+/i.test(u)
  const slugWords = (u) => ((String(u || '').match(/\/comments\/[a-z0-9]+\/([^/?#]+)/i) || [])[1] || '').toLowerCase().split(/[_-]+/).filter((w) => w.length > 2)
  const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 3)

  // numbers in "items 7, 10 and 11", "items 3-6", "#5", "item no. 5", "nos 2 & 3"
  function numList(s) {
    const out = []
    String(s).replace(/(\d{1,3})\s*(?:-|to|through|thru|–|—)\s*(\d{1,3})|(\d{1,3})/gi, (m, a, b, c) => {
      if (a) { const x = +a, y = +b; if (y >= x && y - x <= 40) for (let i = x; i <= y; i++) out.push(i) } else out.push(+c)
      return m
    })
    return out
  }
  const ITEM_RE = /\b(?:items?|tasks?|nos?\.?|numbers?|#)\s*#?\s*(\d{1,3}(?:\s*(?:,|&|and|\/|\+|or|-|to|through|thru|—)\s*#?\s*\d{1,3})*)/gi
  const LEAD_RE = /^\s*(?:[-*•>]+\s*)?(?:\*\*)?#?(\d{1,3})(?:\*\*)?\s*(?:[.):\]]|—|-\s)\s*/

  /* code patterns for each item, e.g. VRE C10 / VREC10 / VRE-C10 / LS Post8 / LS P8 */
  function codeRe(label) {
    const m = String(label || '').trim().match(/^([A-Za-z0-9]{1,8})\s+([A-Za-z]+)\s*0*(\d{1,4})$/)
    if (!m) return null
    const code = m[1].replace(/[^a-z0-9]/gi, ''), kind = m[2].toLowerCase(), n = m[3]
    const k = kind[0] === 'p' ? '(?:post|p)' : kind[0] === 'r' ? '(?:reply|r)' : '(?:c|comment|com)'
    return new RegExp('(?<![a-z0-9])' + code + '[\\s\\-_./:]*' + k + '[\\s\\-_#]*0*' + n + '(?![0-9])', 'i')
  }

  /* ---------- split the text into lines/sentences, keeping table rows whole ---------- */
  function segments(text) {
    const out = []
    wordNums(clean(text)).split('\n').forEach((raw, li) => {
      let line = raw.trim(); if (!line) { out.push({ blank: true, li }); return }
      if (/^\|?\s*:?-{2,}/.test(line) && !/[a-z]/i.test(line)) return // table divider
      const isRow = (line.match(/\|/g) || []).length >= 2 || (line.match(/\t/g) || []).length >= 2
      if (isRow) { out.push({ text: line.replace(/\t/g, ' | '), li, row: true }); return }
      // split long lines into sentences (not inside links)
      const keep = []; let t = line.replace(URL_RE, (m) => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0002' })
      t.split(/(?<=[.!?;])\s+(?=(?:[A-Z*•#\-]|items?\b|\d+[.)]))/).forEach((s) => {
        s = s.replace(/\u0001(\d+)\u0002/g, (_, i) => keep[+i]).trim(); if (s) out.push({ text: s, li })
      })
    })
    return out
  }

  /* status words in a piece of text, with positions; negated ones are skipped */
  function hits(t) {
    const out = [], taken = []
    const free = (a, b) => !taken.some(([x, y]) => a < y && b > x)
    const masked = t.replace(URL_RE, (m) => ' '.repeat(m.length))
    PHR.forEach(({ re, s }) => {
      re.lastIndex = 0; let m
      while ((m = re.exec(masked))) {
        const a = m.index, b = a + m[0].length; if (!free(a, b)) continue
        const before = masked.slice(Math.max(0, a - 40), a)
        if (NEG.test(before) && !/^(?:not|didn|did not)/i.test(m[0])) { taken.push([a, b]); continue }
        taken.push([a, b]); out.push({ s, at: a, end: b, w: m[0] })
      }
    })
    EMO.forEach(([re, s]) => { const m = masked.match(re); if (m) out.push({ s, at: masked.indexOf(m[0]), end: masked.indexOf(m[0]) + m[0].length, w: m[0], emo: true }) })
    return out.sort((a, b) => a.at - b.at)
  }
  // a short line that sets the status for the lines under it: "⏭️ Skipped (2)", "## Removed", "Published:"
  function headerStatus(seg) {
    const t = seg.text.replace(/[*_#>`]/g, '').trim()
    if (t.length > 70 || URL_RE.test(t)) { URL_RE.lastIndex = 0; return null }
    URL_RE.lastIndex = 0
    if (ITEM_RE.test(t)) { ITEM_RE.lastIndex = 0; return null } ITEM_RE.lastIndex = 0
    const words0 = t.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean)
    if (words0.length > 7) return null
    const hs = hits(t); if (!hs.length) return null
    if (!(/[:(]\s*\d*\s*\)?\s*$/.test(t) || /^\W/u.test(t) || words0.length <= 4)) return null
    return hs[0].s
  }

  /* ---------- the reader ---------- */
  function read(text, items) {
    items = (items || []).filter((x) => x && x.key)
    const byPos = {}; items.forEach((x) => { byPos[x.pos] = x })
    const codes = items.map((x) => ({ x, re: codeRe(x.label) })).filter((c) => c.re)
    const segs = segments(text)
    const sig = {} // key -> signals
    const loose = []
    let ctx = null, ctxLeft = 0, tableHead = null
    const add = (x, s) => { (sig[x.key] = sig[x.key] || []).push(s) }

    segs.forEach((seg) => {
      if (seg.blank) { if (ctxLeft > 0) ctxLeft--; return }
      const t = seg.text
      const hs0 = headerStatus(seg)
      if (hs0 && !seg.row) { ctx = hs0; ctxLeft = 2; return }
      // table header row: remember which column says what
      if (seg.row && !tableHead && /\b(item|#|task|code|status|result|link|url)\b/i.test(t) && !URL_RE.test(t)) { URL_RE.lastIndex = 0; tableHead = t.split('|').map((c) => c.trim().toLowerCase()); return }
      URL_RE.lastIndex = 0

      // 1) which items does this line talk about? codes first, then "item 5", then a leading "5."
      const refs = [] // { x, at, end, how }
      codes.forEach(({ x, re }) => { const m = t.match(re); if (m) refs.push({ x, at: t.search(re), end: t.search(re) + m[0].length, how: 'code' }) })
      const codeKeys = new Set(refs.map((r) => r.x.key))
      let m; ITEM_RE.lastIndex = 0
      while ((m = ITEM_RE.exec(t))) {
        const ns = numList(m[1]); const a = m.index, b = a + m[0].length
        ns.forEach((n) => { const x = byPos[n]; if (x && !codeKeys.has(x.key) && !refs.some((r) => r.x.key === x.key)) refs.push({ x, at: a, end: b, how: 'num', group: a }) })
      }
      if (!refs.length) {
        const lm = t.match(LEAD_RE)
        if (lm && byPos[+lm[1]] && !codes.length) refs.push({ x: byPos[+lm[1]], at: 0, end: lm[0].length, how: 'lead' })
        else if (lm && byPos[+lm[1]]) refs.push({ x: byPos[+lm[1]], at: 0, end: lm[0].length, how: 'lead', weak: true })
      }
      // table rows: an "item"/"#" column number
      if (seg.row && !refs.length && tableHead) {
        const cells = t.split('|').map((c) => c.trim()); const ic = tableHead.findIndex((h) => /^(item|#|no\.?|task)$/.test(h))
        if (ic >= 0 && /^\d{1,3}$/.test(cells[ic] || '') && byPos[+cells[ic]]) refs.push({ x: byPos[+cells[ic]], at: 0, end: 0, how: 'col' })
      }
      const links = (t.match(URL_RE) || []).map(fullLink).filter(isReddit); URL_RE.lastIndex = 0
      const hs = hits(t)
      // no number and no code: "the Vielight comment was removed", "r/Spanish post is live" -> only if exactly one item fits
      if (!refs.length && (hs.length || links.length)) {
        const low = ' ' + t.toLowerCase().replace(URL_RE, ' ') + ' '; URL_RE.lastIndex = 0
        const ty = /\b(post|thread)\b/.test(low) ? 'post' : /\breply\b/.test(low) ? 'reply' : /\bcomment/.test(low) ? 'comment' : ''
        const fits = items.filter((x) => {
          const b = String(x.brand || '').toLowerCase(), sb = String(x.sub || '').toLowerCase().replace(/^r\//, '')
          const byB = b && b.length > 2 && low.includes(b), byS = sb && new RegExp('\\br/' + sb.replace(/[^a-z0-9_]/g, '') + '\\b').test(low)
          if (!byB && !byS) return false
          if (ty === 'post') return x.type === 'post'
          if (ty === 'reply') return x.type === 'reply'
          if (ty === 'comment') return x.type !== 'post'
          return true
        })
        if (fits.length === 1) refs.push({ x: fits[0], at: 0, end: 0, how: 'name' })
      }

      if (!refs.length) {
        // no item named: a link alone is matched later by its post id / title; a status line alone is ignored
        links.forEach((u) => loose.push({ url: u, line: t, s: hs.length ? hs[0].s : (ctxLeft > 0 ? ctx : null) }))
        return
      }
      // 2) the status for each item: a word right after it, or (for the items the line starts with) the line's first status word, or the section heading
      const firstAt = Math.min(...refs.map((r) => r.at))
      const leadEnd = (() => { let e = 0; refs.forEach((r) => { if (r.at <= firstAt + 40 && r.at - e < 25) e = Math.max(e, r.end) }); return e })()
      refs.forEach((r) => {
        const leading = r.at <= Math.max(firstAt, 0) + 2 || r.end <= leadEnd || r.at < 30
        let s = null, w = ''
        const near = hs.find((h) => h.at >= r.end && h.at - r.end <= 24)
        if (near) { s = near.s; w = near.w }
        else if (leading) {
          const after = hs.filter((h) => h.at >= leadEnd)
          const strong = after.find((h) => h.s !== 'live') // "skipped ... left no live target": the first non-live word wins over a later "live"
          const pick = after.length ? (after[0].s === 'live' && strong && !links.length ? strong : after[0]) : hs[0]
          if (pick) { s = pick.s; w = pick.w }
        }
        if (!s && ctxLeft > 0 && ctx && leading) { s = ctx; w = '(heading)' }
        if (s === 'skipped' || s === 'pending') { const why0 = hs.find((h) => h.s === 'issue' && h.at > r.end); if (why0) { s = 'issue'; w = why0.w } } // "not done, karma too low": the reason makes it an issue
        // a code mentioned only in passing ("after VRE C3 was removed" handled above via "near")
        let url = ''
        if (links.length === 1 && (refs.length === 1 || leading)) url = links[0]
        else if (links.length > 1 && links.length === refs.length) url = links[refs.indexOf(r)]
        else if (links.length > 1) { const own = links.find((u) => linkFits(u, r.x)); if (own) url = own }
        if (url && !s) s = 'live'
        if (!s && !url) return
        if (r.weak && !url && !s) return
        add(r.x, { s: s || 'live', url, note: t.replace(URL_RE, '').replace(/\s+/g, ' ').trim().slice(0, 240), why: w, how: r.how })
        URL_RE.lastIndex = 0
      })
    })

    // 3) links that named no item: match by post id, the thread, the parent post, or title words
    const usedUrl = new Set(Object.values(sig).flat().map((s) => s.url).filter(Boolean))
    const left = loose.filter((l) => !usedUrl.has(l.url))
    const stillOpen = (x) => !x.hasLink && !(sig[x.key] || []).some((s) => s.url)
    const unmatched = []
    left.forEach((l) => {
      const fit = items.filter((x) => stillOpen(x) && linkFits(l.url, x))
      const best = fit.length === 1 ? fit[0] : fit.length > 1 ? rankFit(l.url, fit) : null
      if (best) add(best, { s: l.s && l.s !== 'live' ? l.s : 'live', url: l.url, note: l.line.replace(URL_RE, '').trim().slice(0, 240), why: 'matched by link', how: 'link' })
      else unmatched.push(l)
      URL_RE.lastIndex = 0
    })

    // 4) one answer per item
    const rows = []
    items.forEach((x) => {
      const ss = sig[x.key]; if (!ss) return
      const url = (ss.find((s) => s.url) || {}).url || ''
      let best = ss[0]; ss.forEach((s) => { if (RANK[s.s] > RANK[best.s]) best = s })
      // a link with "live" beats a vague "skipped" from a heading; an explicit deletion always wins
      if (best.s === 'skipped' && url && ss.some((s) => s.url && s.s === 'live')) best = ss.find((s) => s.url && s.s === 'live')
      const sure = ss.some((s) => s.how === 'code' || s.how === 'link') ? 'high' : ss.some((s) => s.how === 'num' || s.how === 'col') ? 'good' : 'check' // 'name' and 'lead' matches are shown as "check this"
      rows.push({ key: x.key, pos: x.pos, label: x.label, status: best.s, url, note: best.note, why: best.why, sure, all: ss.map((s) => s.s) })
    })
    return { rows, loose: unmatched }
  }
  function linkFits(u, x) {
    const pid = postIdOf(u); if (!pid) return false
    if (x.type === 'post') {
      if (isCommentLink(u)) return false
      const s = subOf(u); if (s && x.sub && !String(x.sub).toLowerCase().split(/[ ,]+/).map((v) => v.replace(/^r\//, '')).includes(s)) return false
      const tw = words(x.title); const sw = slugWords(u); return !tw.length || !sw.length || sw.some((w) => tw.includes(w)) || tw.some((w) => sw.includes(w.slice(0, 6)))
    }
    const target = x.postUrl || x.thread || ''
    return !!target && postIdOf(target) === pid && isCommentLink(u)
  }
  function rankFit(u, xs) {
    const sw = slugWords(u); let best = null, sc = -1
    xs.forEach((x) => { const tw = words(x.title); const k = sw.filter((w) => tw.includes(w)).length; if (k > sc) { sc = k; best = x } })
    return sc > 0 ? best : null
  }

  /* ---------- AI: prompt and answer parsing ---------- */
  function aiPrompt(items, text, compact) {
    const list = items.map((x) => x.pos + ' | ' + x.label + ' | ' + (x.type === 'post' ? 'post' : x.type === 'reply' ? 'reply' : 'comment') + ' | r/' + (x.sub || '?') + (compact ? '' : ' | ' + String(x.title || '').slice(0, 60) + (x.thread ? ' | ' + x.thread : ''))).join('\n')
    return 'You read a work report about Reddit posts and comments and say what happened to each plan item it mentions.\n'
      + 'Plan items (number | code | type | subreddit' + (compact ? '' : ' | title | thread') + '):\n' + list + '\n\n'
      + 'Rules: match items by their code (e.g. VRE C10), number, subreddit, title or link. Only include items the report clearly talks about; never guess. '
      + 'status is one of: live (published), deleted (published then removed), issue (could not publish or needs changes), skipped, pending. '
      + 'url is the Reddit link of what was published, if the report gives one. note is a short reason in plain words.\n'
      + 'Answer ONLY with JSON: [{"pos":4,"status":"deleted","url":"","note":"removed by mods"}]\n\nReport:\n' + text
  }
  function aiParse(answer, items) {
    const t = String(answer || '').replace(/```(?:json)?/g, ''); const a = t.indexOf('['), z = t.lastIndexOf(']')
    if (a < 0 || z <= a) return []
    let arr = []; try { arr = JSON.parse(t.slice(a, z + 1)) } catch (e) { return [] }
    const byPos = {}; items.forEach((x) => { byPos[x.pos] = x })
    return (Array.isArray(arr) ? arr : []).map((r) => {
      const x = byPos[+(r && r.pos)]; if (!x) return null
      const s = String(r.status || '').toLowerCase(); const st = RANK[s] ? s : /delet|remov/.test(s) ? 'deleted' : /skip/.test(s) ? 'skipped' : /pend|wait/.test(s) ? 'pending' : /live|publish|post|done/.test(s) ? 'live' : /issue|fail|block|error|chang/.test(s) ? 'issue' : ''
      if (!st) return null
      const url = r.url && isReddit(String(r.url)) ? fullLink(String(r.url)) : ''
      return { key: x.key, pos: x.pos, label: x.label, status: st, url, note: String(r.note || '').slice(0, 240) }
    }).filter(Boolean)
  }
  // merge the AI's answer into the rules' answer: fill gaps, mark disagreements
  function merge(rules, ai) {
    const out = rules.rows.map((r) => Object.assign({}, r))
    ai.forEach((a) => {
      const r = out.find((x) => x.key === a.key)
      if (!r) { out.push(Object.assign({}, a, { why: 'AI', sure: 'ai', all: [a.status] })); return }
      if (!r.url && a.url) r.url = a.url
      if (r.status !== a.status) r.ai = a.status
      if (!r.note && a.note) r.note = a.note
    })
    out.sort((a, b) => a.pos - b.pos)
    return { rows: out, loose: rules.loose.filter((l) => !out.some((r) => r.url === l.url)) }
  }
  function chunks(text, size) {
    const out = []; let cur = ''
    clean(text).split(/\n(?=\s*\n)|\n/).forEach((p) => { if ((cur + '\n' + p).length > size && cur) { out.push(cur); cur = p } else cur = cur ? cur + '\n' + p : p })
    if (cur) out.push(cur)
    return out.flatMap((c) => (c.length > size ? c.match(new RegExp('[\\s\\S]{1,' + size + '}', 'g')) : [c]))
  }

  const RREAD = { read, aiPrompt, aiParse, merge, chunks, codeRe, segments, hits, fullLink }
  if (typeof module !== 'undefined' && module.exports) module.exports = RREAD
  root.RREAD = RREAD
})(typeof window !== 'undefined' ? window : globalThis)
