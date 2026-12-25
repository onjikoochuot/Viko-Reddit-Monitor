/* Task reader shared by "Import or paste tasks", "Upload work done" and Write a batch's "Paste what the AI wrote".
   Plain functions only: no page, no database, no network. index.html passes in what it knows (brands, learned rules,
   work already in the app) and does the AI calls. Tested by dev/importer.test.mjs (node --test dev). */
(function (root) {
  'use strict'
  const RTHREAD = /reddit\.com\/r\/[^\s/]+\/comments\/[a-z0-9]+/i
  const RURL = /https?:\/\/[^\s<>"'`|)\]]+/gi
  const RMEDIA = /\.(png|jpe?g|gif|webp|mp4|mov|webm)(\?|$)|(^|\/\/)(i|v|preview)\.redd\.it\/|imgur\.com\//i
  const MAXP = 2000 // one AI prompt (AnyAPI "ask") can hold at most this many characters

  // ---------- small helpers ----------
  const S = (x) => (x == null ? '' : String(x))
  const trimUrl = (u) => S(u).replace(/[.,;:!?*_'"»”’>]+$/, '')
  const normLink = (u) => trimUrl(S(u).trim()).split(/[?#]/)[0].replace(/\/+$/, '').replace(/^https?:\/\/(?:old\.|new\.|np\.|www\.|m\.)?reddit\.com/i, 'https://www.reddit.com')
  const linksIn = (s) => (S(s).match(RURL) || []).map(trimUrl)
  const threadIn = (s) => { const u = linksIn(s).find((x) => RTHREAD.test(x)); if (u) return normLink(u); const m = S(s).match(/(?:www\.)?reddit\.com\/r\/[^\s/]+\/comments\/[a-z0-9]+[^\s]*/i); return m ? normLink('https://' + m[0].replace(/^www\./i, 'www.')) : '' }
  const subOfLink = (u) => ((S(u).match(/\/r\/([^/]+)\/comments\//i) || [])[1] || '')
  const isReplyLink = (u) => /\/comments\/[a-z0-9]+\/[^/\s]*\/[a-z0-9]+/i.test(normLink(u))
  const cleanSub = (s) => S(s).trim().replace(/^\/?r\//i, '').replace(/[^A-Za-z0-9_].*$/, '')
  // one or several subreddits ("r/Spain, r/languagelearning or r/expats", "Spain / languagelearning") -> "Spain, languagelearning, expats"
  const cleanSubs = (s) => {
    const t = S(s).replace(/https?:\/\/\S+/g, (u) => { const m = u.match(/\/r\/([A-Za-z0-9_]{2,21})/); return m ? ' r/' + m[1] + ' ' : ' ' })
    let names = [...t.matchAll(/(?:^|[^A-Za-z0-9_])\/?r\/([A-Za-z0-9_]{2,21})/g)].map((m) => m[1])
    if (!names.length) names = t.split(/\s*(?:,|;|\||\/|\bor\b|\band\b|\n)\s*/i).map((x) => x.trim()).filter((x) => /^[A-Za-z0-9_]{2,21}$/.test(x))
    const out = []; names.forEach((n) => { if (!out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n) })
    return out.slice(0, 8).join(', ')
  }
  const keyOf = (s) => { s = S(s).trim(); const d = s.match(/\d+/); return d ? 'n' + (+d[0]) : s.toLowerCase().replace(/\s+/g, ' ') }
  const sleepless = 0 // (kept for symmetry with the page; no timers here)
  void sleepless

  // letters and digits only, lower case, with a map back to the original text (for exact copies and checks)
  function stream(src) {
    const s = S(src), out = [], map = []
    for (let i = 0; i < s.length;) {
      const cp = s.codePointAt(i), ch = String.fromCodePoint(cp)
      const low = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      if (/^[\p{L}\p{N}]+$/u.test(low)) for (const c of low) { out.push(c); map.push(i) }
      i += ch.length
    }
    return { s: out.join(''), map, src: s }
  }
  const words = (s) => S(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  const nz = (s) => words(s).join(' ')

  // where a piece of text sits in the original: returns the original wording (line breaks, emojis, links kept)
  function findSpan(ST, piece, from) {
    const p = stream(piece).s
    if (!p) return null
    let at = ST.s.indexOf(p, from || 0)
    if (at < 0 && from) at = ST.s.indexOf(p)
    if (at < 0) return null
    let a = ST.map[at], last = ST.map[at + p.length - 1]
    let b = last + String.fromCodePoint(ST.src.codePointAt(last)).length
    const pre = (S(piece).match(/^[^\p{L}\p{N}]*/u) || [''])[0].trim(), suf = (S(piece).match(/[^\p{L}\p{N}]*$/u) || [''])[0].trim()
    if (pre) { const before = ST.src.slice(0, a), t = before.trimEnd(); if (t.endsWith(pre)) a = t.length - pre.length }
    if (suf) { const after = ST.src.slice(b), lead = after.length - after.trimStart().length; if (after.trimStart().startsWith(suf)) b = b + lead + suf.length }
    const le = ST.src.indexOf('\n', b), restLine = ST.src.slice(b, le < 0 ? ST.src.length : le)
    const tail = restLine.split(/[|\t]/)[0]
    if (tail.trim() && !/[\p{L}\p{N}]/u.test(tail)) b += tail.trimEnd().length
    const ls = ST.src.lastIndexOf('\n', a - 1) + 1, head = ST.src.slice(ls, a).split(/[:|\t]/).pop()
    const lead = head.replace(/^[\s\-*•>]+/, '')
    if (lead.trim() && !/[\p{L}\p{N}]/u.test(lead)) a -= lead.length
    return { a, b, text: ST.src.slice(a, b), end: at + p.length }
  }
  function bigrams(ws) { const set = new Set(); for (let i = 0; i + 1 < ws.length; i++) set.add(ws[i] + ' ' + ws[i + 1]); return set }
  function coverage(srcWords, srcBi, piece) {
    const w = words(piece)
    if (!w.length) return 1
    if (w.length === 1) return srcWords.has(w[0]) ? 1 : 0
    let hit = 0
    for (let i = 0; i + 1 < w.length; i++) if (srcBi.has(w[i] + ' ' + w[i + 1])) hit++
    return hit / (w.length - 1)
  }

  // labels the AI sometimes copies into a text ("Comment 2:", "Body:") are taken off
  const LEAD = /^\s*(?:[-*•]\s*)?\**\s*(?:(?:comment|reply|answer|response)(?:\s*#?\s*\d+)?(?:\s*of\s*\d+)?(?:\s*(?:under|for|on)\s+(?:the\s+)?(?:post|task|thread)\s*#?\s*\d*)?|post\s*body|body|text|post\s*title|title|post|comment\s*text)\s*\**\s*[:\-–—]\s*/i
  const clean = (s) => S(s).replace(/\r/g, '').replace(LEAD, '').replace(/^\s*\n/, '').replace(/\s+$/, '').replace(/^[ \t]+/, '')
  const cleanTitle = (s) => clean(s).replace(/^["“]|["”]$/g, '').replace(/\s*\n\s*/g, ' ').trim()

  // ---------- dates ----------
  const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  function parseDue(txt, today) {
    const t = S(txt).toLowerCase().trim(), now = today ? new Date(today) : new Date()
    if (!t) return ''
    let m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
    if (m) return ymd(new Date(+m[1], +m[2] - 1, +m[3]))
    if (/\btoday\b/.test(t)) return ymd(now)
    if (/\btomorrow\b/.test(t)) return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
    const di = DAYS.findIndex((d) => new RegExp('\\b' + d.slice(0, 3) + '(' + d.slice(3) + ')?\\b').test(t))
    if (di >= 0) { const add = ((di - now.getDay()) + 7) % 7 || 7; return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + add)) }
    m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?(?:\s+(\d{4}))?/) || null
    let d = 0, mo = -1, y = now.getFullYear()
    if (m && MON.includes(m[2])) { d = +m[1]; mo = MON.indexOf(m[2]); if (m[3]) y = +m[3] }
    else { m = t.match(/\b([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/); if (m && MON.includes(m[1])) { mo = MON.indexOf(m[1]); d = +m[2]; if (m[3]) y = +m[3] } }
    if (mo < 0) { m = t.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/); if (m) { d = +m[1]; mo = +m[2] - 1; if (m[3]) y = +m[3] < 100 ? 2000 + +m[3] : +m[3] } }
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return ''
    let r = new Date(y, mo, d)
    if (!/\d{4}/.test(t) && r < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60)) r = new Date(y + 1, mo, d)
    return ymd(r)
  }

  // ---------- splitting long text into AI parts without cutting a post or a comment ----------
  const STRONG = /^\s*(?:#+\s*)?\**\s*(?:(?:task|post|new post|thread|brand|client|item|job)\s*#?\s*\d+\b|(?:task|brand|client|subreddit|community|post title|title|new post)\s*[:\-–]|={3,}|-{3,}|_{3,}|\d+\s*[.)]\s+(?:post|new post|task)\b)/i
  const SOFT = /^\s*(?:[-*•]\s+|\d+\s*[.)]\s+|\**\s*(?:comment|reply|answer|response|body|post body|text|link|thread|url|deadline|due|note|notes)\b[^:\n]{0,40}:)/i
  const WA = /^\s*\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\]?\s*(?:-\s*)?[^:\n]{1,40}:\s*/i
  function blocks(text) {
    const lines = S(text).replace(/\r/g, '').split('\n'), out = []
    let cur = null
    const start = (strong) => { cur = { lines: [], strong }; out.push(cur) }
    lines.forEach((ln) => {
      const body = ln.replace(WA, '')
      const strong = STRONG.test(body), soft = !strong && SOFT.test(body), blank = !ln.trim()
      if (!cur || strong || (soft && cur.lines.some((x) => x.trim()))) start(strong)
      else if (!blank && cur.lines.length && !cur.lines[cur.lines.length - 1].trim()) start(false)
      cur.lines.push(ln)
    })
    return out.map((b) => ({ t: b.lines.join('\n'), strong: b.strong })).filter((b) => b.t.trim() || b.t)
  }
  function cutLong(t, room) { // a single block longer than one part: cut at a line end, else a sentence end
    const out = []
    let x = t
    while (x.length > room) {
      let k = x.lastIndexOf('\n', room)
      if (k < room * 0.5) k = Math.max(x.lastIndexOf('. ', room), x.lastIndexOf('? ', room), x.lastIndexOf('! ', room)) + 1
      if (k < room * 0.5) k = x.lastIndexOf(' ', room)
      if (k < room * 0.3) k = room
      out.push(x.slice(0, k)); x = x.slice(k)
    }
    if (x.trim()) out.push(x)
    return out
  }
  function split(text, room) {
    room = Math.max(300, room || 1200)
    const bl = blocks(text), parts = []
    let cur = [], len = 0
    const flush = (n) => { const take = cur.splice(0, n == null ? cur.length : n); const t = take.map((b) => b.t).join('\n'); if (t.trim()) parts.push(t.replace(/^\n+|\s+$/g, '')); len = cur.reduce((a, b) => a + b.t.length + 1, 0) }
    for (const b of bl) {
      if (b.t.length > room) { flush(); cutLong(b.t, room).forEach((p) => { if (p.trim()) parts.push(p.replace(/^\n+|\s+$/g, '')) }); continue }
      if (len + b.t.length + 1 > room) {
        // move the task that is still open (from its last start line) to the next part, so it stays whole
        let cut = -1
        for (let i = cur.length - 1; i > 0; i--) if (cur[i].strong) { cut = i; break }
        while (cut > 1 && cur[cut - 1].strong && cur[cut - 1].t.length < 160) cut--
        const before = cut > 0 ? cur.slice(0, cut).reduce((a, x) => a + x.t.length + 1, 0) : 0
        if (cut > 0 && before >= room * 0.3 && len - before + b.t.length + 1 <= room) flush(cut)
        else flush()
      }
      cur.push(b); len += b.t.length + 1
    }
    flush()
    return parts
  }

  // ---------- the AI question ----------
  function taskAsk(o) {
    o = o || {}
    const others = (o.others || []).filter(Boolean).join(', ').slice(0, 200)
    const ex = (o.examples || []).filter(Boolean).slice(0, 4).join(' ').slice(0, 360)
    return 'Do not search the web. Split the text into Reddit marketing work items. Return only a JSON array, one object per item, in order: ' +
      '{"k":"post|comment|reply","task":"","under":"","sub":"","title":"","body":"","link":"","brand":"","due":"","note":"","use":[]}. ' +
      'post = a NEW post: title and body apart, never put the title in the body. comment = ONE comment: one object per comment, never join two or cut one. ' +
      'reply = an answer to a comment, link = that comment\'s link. link = the Reddit thread a comment goes on; empty if it goes under a new post from this text, then under = that post\'s task number or title. ' +
      'sub = the subreddit(s) to post in, comma-separated when several are suggested. task = task number or name. use = links the text says to include. note = instructions for the writer. due = deadline. ' +
      'Copy every text exactly (line breaks, links, emojis). Skip chat that is not work.' +
      (o.brand ? ' Brand now: ' + S(o.brand).slice(0, 60) + (others ? '; others: ' + others : '') + '. brand = the brand an item names, else empty.' : '') +
      (ex ? ' Learned: ' + ex : '') + '\nText:\n'
  }
  const doneAsk = () => 'Do not search the web. The text below is part of a report of Reddit work that was published. Return only a JSON array, one object per published Reddit link: {"link":"","text":"","title":"","brand":"","subreddit":"","task":"","status":""}. text = the comment or post text written for that link, title = a post title if any, brand = a brand or client name if shown, status = "live" or "deleted" only if the text says so. Copy texts exactly. Text:\n'

  function parseJson(ans) {
    const t = S(ans).replace(/\\([[\]_*])/g, '$1').replace(/```(?:json)?/g, '')
    const a = t.indexOf('['), z = t.lastIndexOf(']')
    if (a < 0 || z < a) { const o = t.indexOf('{'), e = t.lastIndexOf('}'); if (o >= 0 && e > o) { try { const j = JSON.parse(t.slice(o, e + 1)); return j && typeof j === 'object' ? [j] : null } catch (x) { return null } } return null }
    try { const j = JSON.parse(t.slice(a, z + 1)); return Array.isArray(j) ? j.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : null } catch (e) { return null }
  }

  // ---------- AI rows (all parts, in order) to tasks; a post in part 1 keeps its comments from part 2 ----------
  function newTask(o) { return Object.assign({ label: '', num: '', sub: '', thread: '', pieces: [], flags: [], brandName: '', due: '', dueText: '', note: '', media: [], reply: false }, o || {}) }
  function fromAI(rows, opt) {
    opt = opt || {}
    const tasks = [], byKey = {}
    let last = null, lastPart = -1
    const hasPost = (t) => t.pieces.some((p) => p.kind === 'post')
    ;(rows || []).forEach((r) => {
      const kraw = S(r.k || r.kind).toLowerCase()
      const k = /repl/.test(kraw) ? 'reply' : /comment/.test(kraw) ? 'comment' : 'post'
      const title = cleanTitle(r.title), body = clean(r.body || r.text), link = threadIn(S(r.link || r.thread_link || r.thread))
      const tkRaw = S(r.task).trim(), tk = tkRaw ? keyOf(tkRaw) : '', under = S(r.under).trim() ? keyOf(r.under) : ''
      if (k === 'post' && !title && !body) return
      if (k !== 'post' && !body) return
      let t = null
      if (k === 'post') {
        const o = tk && byKey[tk]
        t = o && !hasPost(o) && !o.thread ? o : null
        if (!t) { t = newTask({ label: tkRaw && isNaN(tkRaw) ? tkRaw : '', num: (tkRaw.match(/\d+/) || [''])[0] }); tasks.push(t); if (tk) byKey[tk] = t }
        t.pieces.unshift({ kind: 'post', ptitle: title, body, links: [] })
        if (title) byKey[keyOf(title)] = byKey[keyOf(title)] || t
      } else if (link) {
        const o = tk && byKey[tk]
        t = o && o.thread === link && !hasPost(o) ? o : last && last.thread === link && !hasPost(last) && (!tk || !last._k || last._k === tk) ? last : null
        if (!t) { t = newTask({ label: tkRaw && isNaN(tkRaw) ? tkRaw : '', num: (tkRaw.match(/\d+/) || [''])[0], thread: link, reply: k === 'reply' || isReplyLink(link), _k: tk }); tasks.push(t); if (tk && !byKey[tk]) byKey[tk] = t }
        t.pieces.push({ kind: 'comment', body, links: [] })
      } else {
        t = (under && byKey[under]) || (tk && byKey[tk]) || last
        if (!t) { t = newTask({ label: tkRaw && isNaN(tkRaw) ? tkRaw : '', num: (tkRaw.match(/\d+/) || [''])[0] }); tasks.push(t); if (tk) byKey[tk] = t }
        if (k === 'reply') t.reply = true
        t.pieces.push({ kind: 'comment', body, links: [] })
        if (r._part != null && r._part !== lastPart && t === last && !under && !tk) t.joined = true // carried over from the part before
      }
      if (!t.sub) t.sub = cleanSubs(r.sub || r.subreddit) || (t.thread ? subOfLink(t.thread) : '')
      if (!t.brandName && S(r.brand).trim()) t.brandName = S(r.brand).trim()
      if (!t.due && S(r.due).trim()) { t.dueText = S(r.due).trim(); t.due = parseDue(r.due, opt.today) }
      if (S(r.note).trim() && !t.note.includes(S(r.note).trim())) t.note = (t.note ? t.note + '\n' : '') + S(r.note).trim()
      const use = [].concat(r.use || r.links || []).map(S).flatMap(linksIn)
      if (use.length) { const p = t.pieces[t.pieces.length - 1]; use.forEach((u) => { if (!p.links.includes(u)) p.links.push(u) }) }
      last = t; if (r._part != null) lastPart = r._part
    })
    tasks.forEach((t) => { t.ai = true; mediaOut(t) })
    return tasks
  }
  function mediaOut(t) { // picture and video links are kept as links to use, and listed apart
    t.pieces.forEach((p) => {
      linksIn((p.ptitle || '') + '\n' + p.body).filter((u) => RMEDIA.test(u)).forEach((u) => { if (!t.media.includes(u)) t.media.push(u) })
    })
  }

  // ---------- codes, label words and writer notes (used by the text reader and the spreadsheet reader) ----------
  const BRAND_CODES = ['AMPM', 'LS', 'CC', 'CA', 'AS', 'VL', 'GT']
  const extraBrands = (opt) => (opt && Array.isArray(opt.brands) ? opt.brands : []).filter((b) => b && b.code)
  function brandByCode(v, opt) {
    const c = S(v).trim().toUpperCase(), x = extraBrands(opt).find((b) => S(b.code).toUpperCase() === c)
    return x ? { code: c, name: S(x.name) } : BRAND_CODES.includes(c) ? { code: c, name: '' } : null
  }
  // "AMPM Post17" -> brand code AMPM + task code Post17; "ORD-1001" -> task code only
  function applyCode(t, str, opt) {
    const v = S(str).trim()
    if (!v) return t
    const m = v.match(/^([A-Za-z]{2,6})(?![A-Za-z0-9])[\s\-_#:./]*(.*)$/), b = m && brandByCode(m[1], opt)
    if (b) {
      t.brandCode = b.code
      if (b.name && !t.brandName) t.brandName = b.name
      const rest = m[2].trim()
      if (rest) { t.code = rest; t.label = rest }
    } else { t.code = v; if (!t.label && isNaN(v)) t.label = v }
    return t
  }
  // label words at the start of a text are taken off ("Actual Comment:", "T:", ...), plus the ones the owner taught (rule 'strip')
  const LBLSTRIP = /^\s*\**\s*(?:actual\s+comment|responding\s+to(?:\s+the)?(?:\s+comment)?|post\s*title|post\s*body|comment\s*text|comment|title|body|text|t|b)\s*\**\s*:\s*/i
  function stripLead(x, learned) {
    x = S(x)
    for (let n = 0; n < 4; n++) {
      let hit = (x.match(LBLSTRIP) || [''])[0].length
      if (!hit && learned) { const l = x.match(/^\s*([A-Za-z][A-Za-z0-9 ]{0,24}?)\s*:\s*/); if (l && learned(l[1].toLowerCase().replace(/\s+/g, ' ').trim()) === 'strip') hit = l[0].length }
      if (!hit) break
      x = x.slice(hit)
    }
    return x
  }
  const INSTR = /^\s*[-*•(\[]*\s*(?:capture|save|copy|record|grab|note down|keep)\b[^\n]{0,50}\b(?:url|link)\b[^\n]{0,30}?\s*[)\]]*\s*$/i
  // notes for the writer about seeding / warming up the account are not part of the text
  const isNoteSentence = (x) => { x = S(x); return (/\bseed(?:ing)?\b/i.test(x) && /\b(?:after|before)\s+\d+|\b\d+\s*(?:h|hrs?|hours?|days?|mins?|minutes?)\b|\baccount\b|\b(?:this|the)\s+(?:post|comment|reply|thread)\b|\bseed(?:ing)?\s+(?:this|it)\b|\bfirst\b|\blater\b/i.test(x)) || (/\bwarm(?:ing)?[\s-]?up\b/i.test(x) && /\b(?:account|acc|first|profile)\b/i.test(x)) || /\b(?:account|acc)\s+warm/i.test(x) }
  function pullNotes(text) {
    const notes = []
    const s1 = S(text).replace(/[(\[]([^()\[\]]{3,200})[)\]]/g, (all, inner) => { if (isNoteSentence(inner)) { notes.push(inner.trim()); return '' } return all })
    const out = s1.split('\n').map((ln) => {
      if (!isNoteSentence(ln)) return ln
      const parts = ln.split(/(?<=[.!?])\s+/)
      parts.filter(isNoteSentence).forEach((p) => notes.push(p.trim()))
      return parts.filter((p) => !isNoteSentence(p)).join(' ')
    })
    return { text: out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, ''), note: notes.join('\n') }
  }
  // one cell "Responding to comment: <link> Actual Comment: <text>" -> the parent link and the text
  function unwrapCell(c) {
    const x = S(c), m = x.match(/responding\s+to(?:\s+the)?(?:\s+comment)?\s*:\s*(\S+)/i)
    if (!m) return { link: '', text: x }
    const before = x.slice(0, m.index).trim(), after = stripLead(x.slice(m.index + m[0].length).trim())
    return { link: threadIn(m[1]) ? trimUrl(m[1]) : '', text: [before, after].filter(Boolean).join('\n') }
  }

  // ---------- the free reading (no AI): labels such as "Title:" or "Comment 2:" ----------
  const LBL = {
    task: /^(task|post \d+ title|item|job)$/, tasknum: /^(task number|task no\.?|number|ref|reference)$/, sub: /^((suggested|preferred|target|recommended|best|possible|chosen|proposed|ideal|main|top)\s+)?(subreddits?|subreddit\s*\(s\)|communit(y|ies)|subs?|sub\s*\(s\))$|^(where|where to post|post (in|on|to)|posting (in|to))$/,
    thread: /^(thread|responding to( the)?( comment| post| thread)?|post to comment under|comment under|goes under|thread link|post link|post url|reddit link|parent post|link to post|original post|parent comment|comment link|parent|(reply|replies|comment|comments|answer|post|goes) (to|on|under|for)( (this|the|that|which|a))?( (comment|post|thread|link|one))?)$/,
    link: /^(link|url)$/, text: /^text$/, title: /^(post title|title|t|headline|subject|question)$/, body: /^(post body|body|b|post text|description|post)$/,
    comment: /^(actual comment|(comment|reply|answer|response) text|text of (the )?(comment|reply)|comment|comment \d+|first comment|reply|reply \d+|response|answer|comment reply|comment \d+ of \d+( under (the )?(post|task) ?\d*)?)$/,
    links: /^(links|links to include|links to use|website|landing page|must use|use link|use links)$/, brand: /^(brand|client|company|for brand)$/,
    due: /^(due|deadline|due date|by|when|post by|publish by)$/, note: /^(notes?|note for (the )?writer|notes for (the )?writer|instructions?|tip|tips|writer notes?)$/,
    media: /^(image|images|picture|photo|media|video|attachment|attachments)$/, ignore: /^(category|step|what to do|status|published link|assigned to|account|date|type|kind)$/,
  }
  // Labels nobody listed: read what the words MEAN. "Go to this post:" / "Open the thread:" point at a thread; "Make this comment:" /
  // "Reply with:" / "Say this:" / "Copy and paste this comment:" give the text. (Written so that the many ways people and AI tools word an
  // instruction all work, with no AI call.) Only used when no exact label matched.
  function fuzzyField(k, v) {
    v = S(v).trim()
    const onlyLink = /^\S+$/.test(v) && !!threadIn(v)
    // "This is the answer: sleep more" is a sentence, not a label
    if (v && !onlyLink && /\b(?:is|was|are|were)\b/.test(k) && !/^here\b/.test(k)) return ''
    const aim = /\b(go to|goto|visit|open|navigate to|head to|find|look at|check out|see|view|go on|jump to|land on)\b/.test(k) || /\b(target|destination|where)\b/.test(k)
    const thing = /\b(post|thread|link|url|page|discussion|question|topic)\b/.test(k)
    if (onlyLink && (thing || aim)) return 'thread'
    if (aim && thing) return 'thread'
    if (/\b(comment|reply|replies|response|answer|message|text|wording|copy|content|draft|script)\b/.test(k) && !/\b(link|url|number|count|status|count|by|date|due)\b/.test(k)) {
      if (/\b(post|new post)\b/.test(k) && /\b(title|headline)\b/.test(k)) return 'title'
      if (/\b(under|on|to|for)\b.*\b(post|thread)\b/.test(k) && !/\b(write|make|say|paste|use|leave|drop|send|type|copy|reply with|comment with)\b/.test(k) && onlyLink) return 'thread'
      return 'comment'
    }
    if (/\b(write|make|say|paste|use|leave|drop|send|submit|type|copy|add|post|publish|create|reply with|comment with|respond with|answer with)\b/.test(k) && /\b(this|following|below|these words|exactly|it)\b/.test(k)) return onlyLink ? 'thread' : /\b(title|headline)\b/.test(k) ? 'title' : 'text'
    if (/^(say|write|reply|respond|answer|comment|type|post|paste)( this| it| exactly| the following| below| with| the text)?$/.test(k)) return onlyLink ? 'thread' : 'comment'
    return ''
  }
  function lblField(k, learned, v) {
    k = S(k).toLowerCase().replace(/\s+/g, ' ').trim()
    const L = learned && learned(k)
    if (L) return L === 'none' ? '' : L
    for (const f in LBL) if (LBL[f].test(k)) return f
    return fuzzyField(k, v)
  }
  function textLabels(s) { const c = {}; S(s).split(/\r?\n/).forEach((l) => { const m = l.replace(WA, '').match(/^\s*[-*•]?\s*\**([A-Za-z][A-Za-z0-9 #()/]{0,32}?)\**\s*:\s*\S/); if (m) { const k = m[1].toLowerCase().replace(/\s+/g, ' ').trim(); if (k.split(' ').length <= 5) c[k] = (c[k] || 0) + 1 } }); return c }
  // label lines with no colon: "Sample comment — Senior engineer, looking for direction", then the text on the next line
  const NCL = /^[ \t]*(?:#+[ \t]*)?(?:[-*•>][ \t]*)?(?:\d+[.)][ \t]*)?((?:(?:sample|example|suggested|draft|proposed|recommended|ready[- ]to[- ]post|final|your|our|the|a|main|full|actual)[ \t]+)*)(comment|reply|response|answer)([ \t]+(?:text|draft|copy|option|version|idea|body|to[ \t]+(?:post|leave|use|add|paste)))?[ \t]*(#?\d*)[ \t]*(?:([—–|\/,-]|\(|\[|(?:for|from|by|as|aimed at|targeting|written as|written by)[ \t])[ \t]*(.{1,160}))?$/i
  const NCV = /^[ \t]*(?:#+[ \t]*)?(?:[-*•>][ \t]*)?(?:make|write|post|leave|use|add|paste|copy and paste|say)[ \t]+(?:this|the following|these|it)(?:[ \t]+(?:as (?:a|the|your)[ \t]+)?(?:comment|reply|response|answer))?(?:[ \t]*(?:[—–(-]|for|from|as)[ \t]*[^.!?]{1,140})?$/i
  function bareLabels(s) {
    const L = s.split('\n'), next = (i) => { for (let j = i + 1; j < L.length; j++) if (L[j].trim()) return L[j]; return '' }
    const starts = (x) => /^\s*(?:#+\s*)?(?:task|post|item|step)\s*#?\s*\d+\b/i.test(x) || /^\s*\S+\s*$/.test(x) && /reddit\.com|redd\.it|^\s*\/?r\//i.test(x)
    return L.map((l, i) => {
      const x = l.replace(/[ \t]+$/, '')
      if (x.length > 200 || /:/.test(x)) return l
      const n = next(i); if (!n || starts(n)) return l
      if (NCV.test(x)) return 'Comment:'
      const m = x.match(NCL); if (!m) return l
      const d = (m[6] || '').trim(), sep = (m[5] || '').trim()
      if (!d) return 'Comment:'
      if (/[.!?]["”’)]*$/.test(d) || /^(?:i|i'm|i’m|i've|i’ve|we|you|my|it|this|that)\b/i.test(d)) return l
      // "Comment from a friend who…" with no other sign can be a sentence, so words like for/from need a "sample/suggested…" in front
      if (/^[a-z]/i.test(sep) && !m[1].trim()) return l
      return 'Comment:'
    }).join('\n')
  }
  const HEADLN = /^\s*(?:#+\s*|[-*•]\s*)?(task|post|item|step)\s*#?\s*(\d{1,3})(?:\s*(?:of|\/)\s*\d{1,3})?(?![\w])\s*[:.)\-–—|]*\s*(.*?)\s*$/i
  const lead = (h) => { const m = S(h).trim().match(/^(.{1,60}?)\s*(?:[—–|:]|\s-\s|\(|-(?=\s))/); return m ? words(m[1]).join(' ') : '' }
  const SENT = /\b(?:is|was|are|were|am|isn't|isn’t)\b/i
  // is the first line after the link a label? -> { text on the same line, desc to keep as a note } or null
  function firstLabel(h, more, learned, shared) {
    h = S(h).trim()
    const c = h.match(/^([^:\n]{1,180}?)\s*:\s*(.*)$/), head = c ? c[1] : h, inline = c ? c[2] : ''
    if (!c && !more) return null
    const m = head.replace(/^#+\s*/, '').match(NCL), d = m ? S(m[6]).trim() : ''
    const bad = (x) => /^(?:i|i'm|i’m|i've|i’ve|we|you|my|it|this|that)\b/i.test(x)
    if (m && (m[1].trim() || (c && (m[3] || /^(?:an?|someone)\b/i.test(d))) || !d || /[—–|(\[]|-/.test(m[5] || '')) && !bad(d) && !(/[.!?]["”’)]*$/.test(d))) return { inline }
    if (NCV.test(head.replace(/^#+\s*/, ''))) return { inline }
    if (c) {
      const k = head.toLowerCase().replace(/\s+/g, ' ').trim(), f = k.split(' ').length <= 8 ? lblField(k, learned, inline) : ''
      if (/^(comment|text|strip)$/.test(f) && (!SENT.test(k) || /^here\b/.test(k) || !inline)) return { inline }
      if (f && !SENT.test(k)) return { stop: true }
      if (!inline && more && h.length <= 160) return { inline, note: head }
      return null
    }
    // a label nobody listed ("Angle — nurse on night shifts"): the same opening words in every task, or a few words and a dash
    if (h.length <= 160 && !/[.!?…]["”’)]*$/.test(h)) { const l = lead(h); if (l && (shared[l] > 1 || (l.split(' ').length <= 4 && !bad(l) && !SENT.test(l)))) return { inline: '', note: h } }
    return null
  }
  // A plan read by its SHAPE, not its words: numbered headings, one Reddit link under each, then a label line (any wording, colon or not) and the text.
  // Returns null when anything does not fit (posts, several comments, deadlines, brands...): then the label reader below takes over.
  function shapePlan(s, learned) {
    const L = s.split('\n'), bl = []
    let kw = ''
    for (const l of L) {
      if (WA.test(l) || INSTR.test(l)) return null
      const m = l.match(HEADLN), r = m ? m[3] : ''
      if (m && (!kw || m[1].toLowerCase() === kw) && (!bl.length || +m[2] === bl[bl.length - 1].n + 1) && (!r || /^[(\[]?\/?r\/[A-Za-z0-9_]{2,21}\/?[)\]]?$/.test(r))) { kw = m[1].toLowerCase(); bl.push({ n: +m[2], label: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2], sub: r ? cleanSubs(r.replace(/[()\[\]]/g, '')) : '', ls: [] }) }
      else if (bl.length) bl[bl.length - 1].ls.push(l)
      else if (l.trim()) return null
    }
    if (!bl.length) return null
    for (const b of bl) {
      const i = b.ls.findIndex((l) => threadIn(l)); if (i < 0) return null
      const ln = b.ls[i].trim(), at = ln.search(/(?:https?:\/\/)?(?:[a-z]+\.)?reddit\.com/i), pre = ln.slice(0, at).trim(), post = ln.slice(at).replace(/^\S+/, '').trim()
      if (at < 0 || post || pre.length > 60 || (pre && !/[:—–-]$/.test(pre))) return null
      let go = pre ? 1 : 0
      for (const l of b.ls.slice(0, i)) {
        const x = l.trim(); if (!x) continue
        const sm = x.match(/^(?:sub(?:reddit)?\s*[:—–-]\s*)?\(?(?:\/?r\/)?([A-Za-z0-9_]{2,21})\/?\)?$/i)
        if (sm && !b.sub && /r\/|^sub/i.test(x)) { b.sub = sm[1]; continue }
        if (x.length > 60 || go || /[.!?]$/.test(x)) return null
        const lf = lblField(x.replace(/\s*:$/, ''), learned, 'https://www.reddit.com/r/a/comments/abc123/')
        if (lf !== 'thread' && lf !== 'link') return null
        go++
      }
      b.thread = threadIn(ln)
      b.rest = b.ls.slice(i + 1).join('\n').replace(/^\s+|\s+$/g, '').replace(/\n\s*[-=_*]{3,}$/, '').split('\n')
      if (!b.rest.join('').trim() || b.rest.some((l) => threadIn(l))) return null
    }
    const shared = {}; bl.forEach((b) => { const l = lead(b.rest[0]); if (l) shared[l] = (shared[l] || 0) + 1 })
    const out = []
    for (const b of bl) {
      const more = b.rest.slice(1).join('\n').trim(), f = firstLabel(b.rest[0], more, learned, shared)
      if (f && f.stop) return null
      const body = f ? (f.inline ? f.inline + '\n' : '') + b.rest.slice(1).join('\n') : b.rest.join('\n')
      // another field further down: not this simple shape
      for (const l of body.split('\n')) {
        const m = l.match(/^\s*[-*•]?\s*(?:\d+\s*[.)]\s*)?([A-Za-z][A-Za-z0-9 #()/']{0,44}?)\s*:/), k = m ? m[1].toLowerCase().replace(/\s+/g, ' ').trim() : ''
        if (k && ((learned && learned(k)) || Object.keys(LBL).some((x) => LBL[x].test(k)))) return null
        const c = l.replace(/:.*$/, '').match(NCL); if (c && (c[1].trim() || c[4]) && l.length <= 160 && !/[.!?]$/.test(l.trim())) return null
      }
      if (!body.trim()) return null
      const n = pullNotes(body)
      out.push(newTask({ label: b.label, num: String(b.n), sub: b.sub, thread: b.thread, reply: isReplyLink(b.thread), note: [f && f.note, n.note].filter(Boolean).join('\n'), pieces: [{ kind: 'comment', body: unq(n.text), links: [] }] }))
    }
    return out
  }
  const unq = (b) => { const q = S(b).trim(), m1 = q.match(/^(["“”„«])([\s\S]*)(["“”»])$/); return m1 && !/["“”„«»]/.test(m1[2]) ? m1[2].trim() : q }
  function parseText(s, opt) {
    opt = opt || {}
    const shaped = shapePlan(S(s).replace(/\r/g, '').replace(/\*\*|__/g, ''), opt.label)
    if (shaped) { shaped.forEach(mediaOut); return shaped }
    s = bareLabels(S(s).replace(/\r/g, '').replace(/\*\*|__/g, ''))
    const learned = opt.label
    const tasks = [], byKey = {}, byItem = {}
    let t = null, cur = null, last = null
    const val = (x) => { const r = pullNotes(x); if (r.note && t) t.note = (t.note ? t.note + '\n' : '') + r.note; return r.text }
    const nt = (lbl) => { t = newTask({ label: lbl || '' }); tasks.push(t); cur = null; last = null; const k = lbl ? keyOf(lbl) : ''; if (k) byKey[k] = t; return t }
    const post = () => { let p = t.pieces.find((x) => x.kind === 'post'); if (!p) { p = { kind: 'post', ptitle: '', body: '', links: [] }; t.pieces.unshift(p) } return p }
    S(s).replace(/\r/g, '').replace(/\*\*|__/g, '').replace(/^([ \t]*(?:[-*•][ \t]*)?(?:\d+[.)][ \t]*)?)(?:comment|reply)[ \t]+(?:on|under|to)[ \t]+(?:this|the|that)[ \t]+(?:post|thread)[ \t]*:/gim, '$1Go to this post:').replace(/^([ \t]*(?:[-*•][ \t]*)?(?:\d+[.)][ \t]*)?)(?:(?:(?:sample|example|suggested|draft|proposed|recommended|ready[- ]to[- ]post|final|your|our|the|a)[ \t]+)*(?:comment|reply|response|answer)(?:[ \t]+(?:text|draft|copy|option|version|idea|to[ \t]+(?:post|leave|use|add|paste)))?[ \t]*\d*|(?:make|write|post|leave|use|add|paste|copy and paste|say)[ \t]+(?:this|the following|these|it)[ \t]+(?:comment|reply|response|answer))[ \t]*(?:(?:(?:[—–-]|\()[^:\n]{1,140}?|[ \t](?:for|from|by|as|in|on|aimed at|targeting|written as|written by)[ \t]+[^:\n]{1,100}?)[ \t]*)?:[ \t]*(?=\S|$)/gim, '$1Comment: ').replace(/(reddit\.com\/\S*|redd\.it\/\S*)[ \t,;—–-]*[ \t]+((?:make|write|post|say|leave|paste|copy and paste|reply with|reply|comment with|comment|your comment|suggested comment|draft comment|text to post|comment text)\b[^:\n]{0,40}:)/gi, '$1\n$2').replace(/(responding\s+to(?:\s+the)?(?:\s+comment)?\s*:\s*\S+)[ \t]+(?=(?:actual\s+comment|comment|text)\s*:)/gi, '$1\n').split('\n').forEach((raw) => {
      const isMsg = WA.test(raw), line = raw.replace(WA, '').replace(/^\s*#+\s*/, '').replace(/^(\s*[-*•]?\s*)step\s*\d+\s*[:.)\-–—]\s+(?=\S)(?!\(?\/?r\/\w+\)?\s*$)/i, '$1')
      if (/^\s*(={3,}|-{3,}|_{3,})\s*$/.test(line)) { t = null; cur = null; last = null; return }
      if (INSTR.test(line)) return
      // numbered plan: "1. AMPM Post17 — STEP 1: NEW POST r/sub" / "2. AMPM C45 — STEP 2: COMMENT on the post from item 1"
      const pl = line.match(/^\s*(\d+)\s*[.)]\s+(.*?)\s*$/), si = pl ? pl[2].search(/\bSTEP\s*\d+/i) : -1
      if (si >= 0) {
        const codePart = pl[2].slice(0, si).replace(/[\s\-–—|:]+$/, '').trim(), act = pl[2].slice(si).replace(/^STEP\s*\d+\s*[:.\-–—]?\s*/i, '').trim(), n = +pl[1]
        const isCom = /^(?:comment|reply)\b/i.test(act), ref = act.match(/\bitem\s*#?\s*(\d+)/i), th = threadIn(act)
        const tmp = applyCode(newTask(), codePart, opt)
        let o = null
        if (isCom && !th) o = ref ? byItem[+ref[1]] : (t && t.pieces.some((p) => p.kind === 'post') ? t : null)
        if (o) t = o
        else { t = newTask(); tasks.push(t); applyCode(t, codePart, opt) }
        byItem[n] = t; cur = null; last = null
        const sm = act.match(/(?:^|\s)\/?r\/([A-Za-z0-9_]{2,21})/); if (sm && !t.sub) t.sub = sm[1]
        if (isCom) { if (th && !o) { t.thread = th; if (isReplyLink(th)) t.reply = true } const p = { kind: 'comment', body: '', links: [], code: tmp.code || '' }; if (tmp.brandCode) p.brandCode = tmp.brandCode; t.pieces.push(p); last = p; cur = { o: p, f: 'body' } }
        else { const p = post(); p.code = tmp.code || ''; if (tmp.brandCode) p.brandCode = tmp.brandCode; last = p; cur = { o: p, f: 'body' } }
        return
      }
      // "Comment 1 of 3 under post 2:" goes under that post
      const under = line.match(/^\s*(?:comment|reply)\s*#?\s*\d*\s*(?:of\s*\d+\s*)?(?:under|for|on)\s+(?:the\s+)?(?:post|task)\s*#?\s*(\d+)\s*[:.)\-–—]?\s*(.*)$/i)
      if (under) { const n = +under[1], posts = tasks.filter((x) => x.pieces.some((p) => p.kind === 'post')), o = byKey['n' + n] || posts[n - 1] || (posts.length === 1 && n === 1 ? posts[0] : null); if (o) t = o; else nt('Post ' + n); const p = { kind: 'comment', body: under[2] || '', links: [] }; t.pieces.push(p); last = p; cur = { o: p, f: 'body' }; return }
      const hd = line.match(/^\s*(task|post|new post|comment|item|step)\s*#?\s*(\d+)\s*[:.)\-–—]?\s*(.{0,80})$/i)
      if (hd && !/^comment/i.test(hd[1]) && !/:\s*\S/.test(line.replace(/^\s*[\w ]+?#?\s*\d+\s*[:.)\-–—]?/, ''))) {
        nt(hd[1].replace(/^\w/, (c) => c.toUpperCase()).replace(/^New post/i, 'Post') + ' ' + hd[2]); t.num = hd[2]
        byKey['n' + (+hd[2])] = t
        const rest = hd[3].trim()
        const rs = rest.match(/(?:^|[\s(\[—–:-])\/?r\/([A-Za-z0-9_]{2,21})\b/)
        if (rs) t.sub = cleanSubs('r/' + rs[1])
        else if (/post/i.test(hd[1]) && rest) post().ptitle = rest
        return
      }
      if (hd && /^comment/i.test(hd[1]) && t) { const p = { kind: 'comment', body: hd[3] || '', links: [] }; if (!hd[3] && /:\s*$/.test(line) === false) p.body = ''; t.pieces.push(p); last = p; cur = { o: p, f: 'body' }; return }
      const m = line.match(/^\s*[-*•]?\s*(?:\d+\s*[.)]\s*)?([A-Za-z][A-Za-z0-9 #()/']{0,44}?)\s*:\s*(.*)$/), f = m ? lblField(m[1], learned, m[2]) : ''
      const fx = m && !f && /^\s*\S+\s*$/.test(m[2]) && threadIn(m[2]) ? 'thread' : f
      if (m && /^https?$/i.test(m[1].trim())) { /* a link, not a label */ } else if (m && fx && fx !== 'ignore') {
        const f = fx
        const v = m[2]
        if (f === 'task') { nt(v.trim()); applyCode(t, v.trim(), opt); return }
        if (!t) nt()
        if (f === 'tasknum') { t.num = (v.match(/\d+/) || [''])[0]; if (t.num) byKey['n' + (+t.num)] = t; cur = null; return }
        if (f === 'sub') { t.sub = cleanSubs(v); cur = null }
        else if (f === 'thread' || f === 'link') {
          const th = threadIn(v)
          if (th) { if (t.pieces.some((p) => p.kind === 'post') || (t.thread && t.thread !== th && t.pieces.length)) { const lb = ''; nt(lb) } t.thread = th; if (isReplyLink(th)) t.reply = true }
          else if (f === 'thread' && !linksIn(v).length && words(v).length >= 4) { const p = { kind: 'comment', body: val(v), links: [] }; t.pieces.push(p); last = p; cur = { o: p, f: 'body' } }
          else if (f === 'thread' && /\d+/.test(v) && byKey['n' + (+(v.match(/\d+/) || [0])[0])]) { const o = byKey['n' + (+(v.match(/\d+/))[0])]; if (o !== t && !t.pieces.length) { tasks.splice(tasks.indexOf(t), 1); t = o } }
          else if (last) last.links = last.links.concat(linksIn(v))
          cur = null
        } else if (f === 'title') { const p = post(); p.ptitle = v.trim(); last = p; cur = { o: p, f: 'ptitle' } }
        else if (f === 'body' && /^\s*\S+\s*$/.test(v) && threadIn(v) && !t.pieces.some((x) => x.kind === 'post')) { if (t.pieces.length || (t.thread && t.thread !== threadIn(v))) nt(''); t.thread = threadIn(v); if (isReplyLink(t.thread)) t.reply = true; cur = null }
        else if (f === 'body') { const p = post(); p.body = val(v); last = p; cur = { o: p, f: 'body' } }
        else if (f === 'text' || f === 'strip') {
          if (cur && cur.f === 'body' && !S(cur.o.body).trim()) cur.o.body = val(v)
          else if (f === 'strip' && cur && cur.f === 'body') cur.o.body += '\n' + val(v)
          else if (f === 'text' && /\bpost\b/i.test(m[1]) && !/\b(comment|reply|response|answer)\b/i.test(m[1]) && !t.thread && !t.pieces.some((x) => x.kind === 'comment')) { const sm2 = m[1].match(/\/?r\/([A-Za-z0-9_]{2,21})/); if (sm2 && !t.sub) t.sub = sm2[1]; const p = post(); if (S(v).trim()) p.body = val(v); last = p; cur = { o: p, f: 'body' } }
          else { const po = t.pieces.find((x) => x.kind === 'post'); if (po && !S(po.body).trim() && !t.pieces.some((x) => x.kind === 'comment')) { po.body = val(v); last = po; cur = { o: po, f: 'body' } } else { const p = { kind: 'comment', body: val(v), links: [] }; t.pieces.push(p); last = p; cur = { o: p, f: 'body' } } }
        }
        else if (f === 'comment' && /^\s*\S+\s*$/.test(v) && threadIn(v) && !t.thread && !t.pieces.length) { t.thread = threadIn(v); if (isReplyLink(t.thread)) t.reply = true; cur = null }
        else if (f === 'comment') { const p = { kind: 'comment', body: val(v), links: [] }; t.pieces.push(p); last = p; cur = { o: p, f: 'body' } }
        else if (f === 'links') { (last || post()).links = (last || post()).links.concat(linksIn(v)); cur = null }
        else if (f === 'brand') { t.brandName = v.trim(); const bc = brandByCode(v, opt); if (bc) { t.brandCode = bc.code; if (bc.name) t.brandName = bc.name }; cur = null }
        else if (f === 'due') { t.dueText = v.trim(); t.due = parseDue(v, opt.today); cur = null }
        else if (f === 'note') { t.note = (t.note ? t.note + '\n' : '') + v.trim(); cur = { o: t, f: 'note' } }
        else if (f === 'media') { linksIn(v).forEach((u) => t.media.push(u)); cur = null }
        return
      }
      if (m && f === 'ignore') { cur = null; return }
      if (/^\s*\S+\s*$/.test(line) && threadIn(line) && /^\s*(https?:\/\/)?(?:(?:www|old|new|np|m)\.)?reddit\.com/i.test(line.trim())) {
        const th = threadIn(line)
        if (!t || t.pieces.length || (t.thread && t.thread !== th)) nt()
        t.thread = th; if (isReplyLink(th)) t.reply = true; cur = null; return
      }
      if (isMsg && cur) cur = null
      if (!cur && t && /^\s*\/?r\/[A-Za-z0-9_]+\s*$/.test(line) && !t.sub) { t.sub = cleanSub(line); return }
      if (cur) { if (cur.f === 'body' && t) { const r = pullNotes(line); if (r.note) t.note = (t.note ? t.note + '\n' : '') + r.note; if (r.text || !r.note) cur.o[cur.f] += '\n' + r.text } else cur.o[cur.f] += '\n' + line }
      else if (t && (t._loose || line.trim())) t._loose = (t._loose || '') + line + '\n'
    })
    // safety net: a task with a link and words nobody claimed. Whatever the label was called, the words are the comment
    tasks.forEach((x) => {
      const ls = S(x._loose).trim(); delete x._loose
      if (!ls || x.pieces.length || !x.thread) return
      const a = ls.split('\n'), rest = a.slice(1).join('\n').trim(), f = firstLabel(a[0], rest, learned, {})
      if (f && !f.stop) { x.pieces.push({ kind: 'comment', body: ((f.inline ? f.inline + '\n' : '') + rest).trim(), links: [] }); if (f.note) x.note = (x.note ? x.note + '\n' : '') + f.note }
      else x.pieces.push({ kind: 'comment', body: ls, links: [] })
    })
    tasks.forEach((x) => { x.pieces.forEach((p) => { if (p.kind === 'comment') p.body = unq(p.body); p.body = S(p.body).replace(/^\n+|\s+$/g, ''); if (p.ptitle != null) p.ptitle = S(p.ptitle).trim() }); x.note = S(x.note).trim(); mediaOut(x) })
    const real = tasks.filter((x) => x.pieces.length || x.thread)
    if (real.length) return real
    // no labels at all: every paragraph is one task
    return S(s).replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.replace(WA, '')).join('\n').trim()).filter(Boolean).map((b) => {
      const th = threadIn(b)
      if (th) { const txt = b.replace(/\S*reddit\.com\/r\/\S+/i, '').trim(); return newTask({ thread: th, reply: isReplyLink(th), pieces: txt ? [{ kind: 'comment', body: txt, links: [] }] : [], guess: true }) }
      const ls = b.split('\n')
      return newTask({ pieces: [{ kind: 'post', ptitle: ls.length > 1 ? ls[0].trim() : '', body: ls.length > 1 ? ls.slice(1).join('\n').trim() : b, links: [] }], guess: true })
    })
  }

  // ---------- spreadsheets ----------
  const IF = { title: 'Post title', body: 'Post body', text: 'Text (post body or comment)', comment: 'Comment (one per column)', thread: 'Link of the post to comment under (or the task it goes under)', sub: 'Subreddit', type: 'Type (post or comment)', task: 'Task number or group', links: 'Links to include', brand: 'Brand', due: 'Deadline', note: 'Notes for the writer', media: 'Pictures or videos', ignore: 'Not used (ignore)' }
  function colGuess(h, vals, learned) {
    const k = S(h).toLowerCase().replace(/\s+/g, ' ').trim(), L = learned && learned(k)
    if (L && IF[L]) return { f: L, how: 'learned' }
    const v = (vals || []).filter((x) => S(x).trim()), n = v.length || 1, share = (re) => v.filter((x) => re.test(S(x))).length / n, avg = v.reduce((a, x) => a + S(x).length, 0) / n
    const by = (f) => ({ f, how: 'name' })
    if (/published|live link|your link|final link|status|^step$|what to do|how to|assigned|^owner|^posted by|^account|^category$/.test(k)) return by('ignore')
    if (/deadline|^due|^when$|post by|publish by|^date$/.test(k)) return by('due')
    if (/^notes?$|instruction|for (the )?writer|^tips?$/.test(k)) return by('note')
    if (/^(brand|client|company)$/.test(k)) return by('brand')
    if (/image|picture|photo|media|video|attachment/.test(k)) return by('media')
    if (/^(task|task ?(no\.?|#|id|number)|order( ?(no\.?|#|id|number))?|group|no\.?|#|id|ref|reference|item)$/.test(k)) return by('task')
    if (/^(target|destination|where to post)$/.test(k)) return by('thread')
    if (/^(type|kind|post or comment|post\/comment|what)$/.test(k) && share(/^\s*(new\s+)?(post|comment|reply)/i) >= 0.5) return by('type')
    if (/^(type|kind|post or comment|post\/comment)$/.test(k)) return by('type')
    if (/subreddit|^sub$|communit|\(sub\)|^where/.test(k)) return by('sub')
    if (/comment (goes )?under|goes under|thread|parent|post (link|url)|reddit (link|url)|original post|^link to post|reply to/.test(k)) return by('thread')
    if (/links? to (include|use)|website|landing|^links$|must use/.test(k)) return by('links')
    if (/title|headline|subject|question/.test(k)) return by('title')
    if (/text to publish|^text$|content|draft|copy|message|^words$|wording/.test(k)) return by('text')
    if (/post body|^body$|description|post text|^post$/.test(k)) return by('body')
    if (/comment|reply|response|answer/.test(k)) return by('comment')
    if (/^(link|url|links)$/.test(k)) return share(RTHREAD) >= 0.5 ? by('thread') : by('links')
    if (!v.length) return { f: 'ignore', how: 'empty' }
    if (share(RTHREAD) >= 0.5) return { f: 'thread', how: 'content' }
    if (share(/^\s*\/?r\/[A-Za-z0-9_]+\s*$/) >= 0.5) return { f: 'sub', how: 'content' }
    if (share(/^\s*(new )?(post|comment|reply)s?\b/i) >= 0.6) return { f: 'type', how: 'content' }
    if (share(/^\s*[A-Za-z]{0,3}\s*\d+\s*$/) >= 0.8) return { f: 'task', how: 'content' }
    if (avg <= 140 && share(/\?\s*$/) >= 0.3) return { f: 'title', how: 'content' }
    if (avg > 40) return { f: 'text', how: 'content' }
    return { f: 'ignore', how: 'unsure' }
  }
  function rowsToTasks(rows, map, opt) {
    opt = opt || {}
    const tasks = [], groups = {}, cols = Object.keys(map || {})
    let t = null
    const get = (r, f) => cols.filter((c) => map[c] === f).map((c) => S(r[c]).trim()).filter(Boolean)
    ;(rows || []).forEach((r) => {
      const g = get(r, 'task')[0] || '', ty = (get(r, 'type')[0] || '').toLowerCase()
      let sub = cleanSubs(get(r, 'sub').join(', '))
      let thAll = get(r, 'thread').join(' '), th = threadIn(thAll)
      const notes = []
      // one text cell: "Responding to comment: <link> Actual Comment: <text>" gives the parent link; label words and seeding notes come off
      const cell = (c) => { const u = unwrapCell(c); if (u.link && !th) th = normLink(u.link); const x = pullNotes(stripLead(u.text, opt.label)); if (x.note) notes.push(x.note); return x.text }
      const ti = get(r, 'title').map((x) => stripLead(x, opt.label)).join(' '), bd = get(r, 'body').map(cell).filter(Boolean).join('\n\n'), tx = get(r, 'text').map(cell).filter(Boolean).join('\n\n'), cms = get(r, 'comment').map(cell).filter(Boolean), ln = get(r, 'links').join(' ')
      // a "Target" column holds a subreddit or a link
      if (thAll && !th) {
        const sm = thAll.match(/^\s*\/?r\/([A-Za-z0-9_]{2,21})\s*\/?\s*$/)
        if (sm) { if (!sub) sub = sm[1]; thAll = '' }
        else if (/post/.test(ty) && !/comment|repl/.test(ty) && /^[A-Za-z0-9_]{2,21}$/.test(thAll.trim()) && !groups[keyOf(thAll)]) { if (!sub) sub = thAll.trim(); thAll = '' }
      }
      const um = ty.match(/(?:under|for|on)\s+(?:the\s+)?(?:post|task|row|ref)?\s*#?\s*([a-z]{0,3}\d+)/i)
      const underKey = !th && thAll ? keyOf(thAll) : um ? keyOf(um[1]) : ''
      if (!ti && !bd && !tx && !cms.length && !th) return
      const kind = /comment|repl/.test(ty) ? 'comment' : /post/.test(ty) ? 'post' : (ti || bd) ? 'post' : 'comment'
      let tk
      if (kind === 'comment' && underKey && groups[underKey]) tk = groups[underKey]
      else if (g && groups[keyOf(g)] && !(kind === 'post' && groups[keyOf(g)].pieces.some((p) => p.kind === 'post'))) tk = groups[keyOf(g)]
      else if (!g && kind === 'comment' && t && !ti && (!th ? !underKey : t.thread === th)) tk = t
      else { tk = newTask({ label: g && isNaN(g) ? g : '', num: (g.match(/\d+/) || [''])[0], sub, thread: kind === 'comment' && th ? th : '' }); if (g) applyCode(tk, g, opt); tasks.push(tk); if (g) groups[keyOf(g)] = tk }
      if (!tk.sub) tk.sub = sub
      if (kind === 'comment' && th && !tk.pieces.some((p) => p.kind === 'post')) { tk.thread = th; if (isReplyLink(th) || /repl/.test(ty)) tk.reply = true }
      const cm = cms.slice()
      if (kind === 'post') {
        let body = bd || tx
        if (!body && /post/.test(ty) && cm.length) body = cm.shift()
        tk.pieces.push({ kind: 'post', ptitle: ti, body, links: linksIn(ln) }); if (bd && tx) tk.pieces.push({ kind: 'comment', body: tx, links: [] })
      }
      else if (tx || bd) tk.pieces.push({ kind: 'comment', body: tx || bd, links: linksIn(ln) })
      cm.forEach((c) => tk.pieces.push({ kind: 'comment', body: c, links: [] }))
      const br = get(r, 'brand')[0]; if (br && !tk.brandName) { const bc = brandByCode(br, opt); if (bc) { tk.brandCode = bc.code; tk.brandName = bc.name || br } else tk.brandName = br }
      const du = get(r, 'due')[0]; if (du && !tk.due) { tk.dueText = du; tk.due = /^\d{5}(\.\d+)?$/.test(du) ? ymd(new Date(Date.UTC(1899, 11, 30) + (+du) * 864e5 + 12 * 3600e3)) : parseDue(du, opt.today) }
      const no = get(r, 'note').concat(notes).join('\n'); if (no && !tk.note.includes(no)) tk.note = (tk.note ? tk.note + '\n' : '') + no
      get(r, 'media').flatMap(linksIn).forEach((u) => tk.media.push(u))
      t = tk
    })
    tasks.forEach(mediaOut)
    return tasks
  }
  // several sheets ("Posts", "Comments", ...): [{name, rows}] -> the columns are guessed per sheet, the tasks are joined
  function sheetsToTasks(sheets, opt) {
    opt = opt || {}
    const out = []
    ;(sheets || []).forEach((sh) => {
      const rows = (sh && sh.rows) || [], heads = []
      rows.forEach((r) => Object.keys(r).forEach((h) => { if (!heads.includes(h)) heads.push(h) }))
      const map = {}
      heads.forEach((h) => { map[h] = colGuess(h, rows.map((r) => r[h]), opt.col).f })
      rowsToTasks(rows, map, opt).forEach((x) => out.push(x))
    })
    return out
  }
  const rowsText = (rows, heads) => (rows || []).map((r, i) => 'Row ' + (i + 1) + ': ' + (heads || Object.keys(r)).filter((h) => S(r[h]).trim()).map((h) => h + ': ' + S(r[h]).trim()).join(' | ')).join('\n')

  // ---------- checking the AI's answer against what was given ----------
  const LABEL_IN = /\n[ \t]*(?:[-*•][ \t]*)?\**[ \t]*(?:comment|reply|answer|response)[ \t]*#?[ \t]*\d*[^:\n]{0,30}:/i
  function verify(tasks, src) {
    const ST = stream(src), sw = words(src), sws = new Set(sw), sbi = bigrams(sw)
    let pos = 0
    const one = (txt, isTitle) => {
      if (!S(txt).trim()) return { v: 'empty', text: txt }
      const sp = findSpan(ST, txt, pos)
      if (sp) { pos = sp.end; return { v: 'exact', text: isTitle ? sp.text.replace(/\s*\n\s*/g, ' ').trim() : sp.text.replace(/^\s*\n/, '').replace(/\s+$/, '') } }
      const c = coverage(sws, sbi, txt)
      return { v: c >= 0.8 ? 'close' : 'miss', text: txt, c }
    }
    tasks.forEach((t) => {
      t.flags = (t.flags || []).filter((f) => f.k !== 'check')
      const miss = []
      const out = []
      t.pieces.forEach((p) => {
        if (p.kind === 'post') {
          const a = one(p.ptitle, true), b = one(p.body)
          p.ptitle = S(a.text); p.body = S(b.text); p.v = [a.v, b.v].includes('miss') ? 'miss' : [a.v, b.v].includes('close') ? 'close' : 'exact'
          if (a.v === 'miss') miss.push('title'); if (b.v === 'miss') miss.push('post text')
          out.push(p); return
        }
        const r = one(p.body)
        // two comments the AI joined: split them where the original has a "Comment 2:" label between them
        if (r.v === 'exact' && LABEL_IN.test('\n' + r.text.split('\n').slice(1).join('\n'))) {
          const bits = ('\n' + r.text).split(LABEL_IN).map(clean).filter((x) => x.trim())
          if (bits.length > 1) { bits.forEach((x) => out.push({ kind: 'comment', body: x, links: [], v: 'exact' })); out[out.length - 1].links = p.links || []; t.flags.push({ k: 'fixed', m: 'Split into ' + bits.length + ' comments, as in your text' }); return }
        }
        if (r.v !== 'exact') {
          const paras = S(p.body).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)
          if (paras.length > 1) {
            const save = pos, sp = paras.map((x) => { const s = findSpan(ST, x, pos); if (s) pos = s.end; return s })
            if (sp.every(Boolean) && sp.slice(1).every((s, i) => LABEL_IN.test('\n' + src.slice(sp[i].b, s.a)))) { sp.forEach((s) => out.push({ kind: 'comment', body: s.text.trim(), links: [], v: 'exact' })); t.flags.push({ k: 'fixed', m: 'Split into ' + sp.length + ' comments, as in your text' }); return }
            pos = save
          }
        }
        p.body = S(r.text); p.v = r.v; if (r.v === 'miss') miss.push('comment ' + (t.pieces.filter((x) => x.kind === 'comment').indexOf(p) + 1))
        out.push(p)
      })
      t.pieces = out
      // the AI cut one comment in two: the original has nothing between them but a line break
      for (let i = t.pieces.length - 1; i > 0; i--) {
        const a = t.pieces[i - 1], b = t.pieces[i]
        if (a.kind !== 'comment' || b.kind !== 'comment' || a.v !== 'exact' || b.v !== 'exact') continue
        const sa = findSpan(ST, a.body), sb = sa && findSpan(ST, b.body, sa.end)
        if (!sa || !sb) continue
        const gap = src.slice(sa.b, sb.a)
        if (/^[ \t]*\n?[ \t]*$/.test(gap)) { a.body = src.slice(sa.a, sb.b); a.links = a.links.concat(b.links || []); t.pieces.splice(i, 1); t.flags.push({ k: 'fixed', m: 'Two parts joined back into one comment, as in your text' }) }
        else if (/^\s*$/.test(gap)) t.flags.push({ k: 'maybeOne', i: i - 1, m: 'Comments ' + i + ' and ' + (i + 1) + ' may be one comment' })
      }
      // never the title inside the body
      const po = t.pieces.find((p) => p.kind === 'post')
      if (po && po.ptitle && po.body) { const tb = stream(po.body).s, tt = stream(po.ptitle).s; if (tt.length >= 8 && tb.startsWith(tt)) { const sp = findSpan(stream(po.body), po.ptitle); if (sp && sp.a < 4) po.body = po.body.slice(sp.b).replace(/^[\s:.\-–—]+/, '') } if (stream(po.body).s === tt) po.body = '' }
      if (miss.length) t.flags.push({ k: 'check', m: 'Not found in your text: ' + miss.join(', ') + '. Check this before importing.' })
    })
    return tasks
  }
  // text from the original that no task uses (so nothing pasted is lost without you seeing it)
  function leftover(tasks, src) {
    const used = new Set()
    tasks.forEach((t) => t.pieces.forEach((p) => words((p.ptitle || '') + ' ' + p.body).forEach((w) => used.add(w))))
    return S(src).replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.trim()).filter((b) => { const w = words(b.replace(WA, '').replace(RURL, ' ')); if (w.length < 6) return false; const n = w.filter((x) => used.has(x)).length; return n / w.length < 0.5 })
  }

  // ---------- checks before import ----------
  function vet(tasks) {
    tasks.forEach((t) => {
      t.flags = (t.flags || []).filter((f) => !['needlink', 'notitle', 'empty'].includes(f.k))
      t.pieces = t.pieces.filter((p) => (p.kind === 'post' ? S(p.ptitle).trim() || S(p.body).trim() : S(p.body).trim()))
      const posts = t.pieces.filter((p) => p.kind === 'post')
      if (posts.length > 1) { posts.slice(1).forEach((p) => { p.kind = 'comment'; p.body = [p.ptitle, p.body].filter(Boolean).join('\n\n'); delete p.ptitle }) }
      const po = t.pieces.find((p) => p.kind === 'post')
      if (po) { const i = t.pieces.indexOf(po); if (i > 0) { t.pieces.splice(i, 1); t.pieces.unshift(po) } }
      if (po && !S(po.ptitle).trim() && po.body) { const fl = po.body.split(/\n|(?<=[.?!])\s/)[0].trim(); po.ptitle = fl.slice(0, 300); po.body = po.body.slice(fl.length).trim(); t.flags.push({ k: 'notitle', m: 'No title was given, so the first line was used. Check it.' }) }
      if (po && t.thread) t.thread = ''
      if (!t.sub && t.thread) t.sub = subOfLink(t.thread)
      if (!t.pieces.length) t.flags.push({ k: 'empty', m: 'Nothing to post' })
      else if (!po && !RTHREAD.test(t.thread)) t.flags.push({ k: 'needlink', m: 'Needs the link of the post to comment under' })
    })
    return tasks.filter((t) => t.pieces.length || t.thread)
  }
  // which brand: the one the text names, else the current one
  function place(tasks, brandOf, cur) {
    let moved = 0
    tasks.forEach((t) => { delete t.bid; if (!t.brandName) return; const b = brandOf(t.brandName); if (b && b.id !== cur) { t.bid = b.id; moved++ } })
    return moved
  }
  // work already in the app (same text, or same thread + same comment), and the same task twice in this list
  function dupes(tasks, have) {
    const txt = new Set(), thr = new Set()
    ;(have || []).forEach((p) => { const k = nz(p.kind === 'post' ? (p.body || p.ptitle) : p.body); if (k.length >= 20) txt.add(k); if (p.thread && k) thr.add(normLink(p.thread) + '|' + k) })
    const seen = new Set()
    let n = 0
    tasks.forEach((t) => {
      t.flags = (t.flags || []).filter((f) => f.k !== 'dup')
      const keys = t.pieces.map((p) => nz(p.kind === 'post' ? ((p.ptitle || '') + ' ' + p.body) : p.body))
      const inApp = t.pieces.length && t.pieces.every((p, i) => { const k = nz(p.kind === 'post' ? (p.body || p.ptitle) : p.body); return (k.length >= 20 && txt.has(k)) || (t.thread && thr.has(normLink(t.thread) + '|' + k)) })
      const sig = normLink(t.thread) + '#' + keys.join('|')
      if (inApp) { t.flags.push({ k: 'dup', m: 'Already in the app (the same text)' }); n++ }
      else if (keys.join('').length >= 10 && seen.has(sig)) { t.flags.push({ k: 'dup', m: 'The same task is twice in this list' }); n++ }
      seen.add(sig)
    })
    return n
  }
  const blocking = (t) => (t.flags || []).some((f) => ['needlink', 'empty'].includes(f.k))
  const needsLook = (t) => (t.flags || []).some((f) => ['check', 'dup'].includes(f.k))
  function kindOf(t) { const po = t.pieces.some((p) => p.kind === 'post'), nc = t.pieces.filter((p) => p.kind === 'comment').length; return po ? (nc ? 'post+' : 'post') : t.reply ? 'reply' : 'comment' }
  function summary(done, curName, nameOf) {
    const posts = done.filter((t) => t.pieces.some((p) => p.kind === 'post')).length, coms = done.reduce((a, t) => a + t.pieces.filter((p) => p.kind === 'comment').length, 0)
    const here = done.filter((t) => !t.bid).length, moved = {}
    done.filter((t) => t.bid).forEach((t) => { const n = nameOf(t.bid) || 'another brand'; moved[n] = (moved[n] || 0) + 1 })
    const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's')
    let s = pl(done.length, 'task') + ' added' + (here === done.length ? ' to ' + curName : '') + ': ' + pl(posts, 'new post') + ', ' + pl(coms, 'comment')
    const mv = Object.entries(moved)
    if (mv.length) s += '; ' + mv.map(([k, v]) => v + ' moved to ' + k).join(', ')
    return s
  }
  // examples the AI gets from what people corrected before
  function examples(rules) {
    const out = []
    ;(rules || []).forEach((r) => {
      if (r.kind === 'aiex' && r.rule && r.rule.s) out.push('"' + S(r.rule.s).slice(0, 70) + '" is a ' + (r.rule.k === 'post' ? 'new post' : r.rule.k === 'reply' ? 'reply' : 'comment') + '.')
      if (r.kind === 'label' && r.rule && r.rule.f && r.rule.f !== 'none' && r.rule.f !== 'ignore') out.push('"' + r.key + ':" means ' + ({ thread: 'thread link', link: 'thread link', task: 'new task', tasknum: 'task number' }[r.rule.f] || r.rule.f) + '.')
      if (r.kind === 'brandalias' && r.rule && r.rule.name) out.push('"' + r.rule.name + '" is a brand name.')
    })
    return out.reverse().slice(0, 4)
  }

  // ---------- learning from what the owner corrected in the preview ----------
  // before = the task as the reader made it, after = the same task after the owner's fixes.
  // For a column the owner re-mapped, put the maps on the tasks: before.colmap = {header: field}, after.colmap = {header: field}.
  function learnFix(before, after) {
    before = before || {}; after = after || {}
    const out = [], seen = new Set()
    const add = (kind, key, rule) => { key = S(key).toLowerCase().replace(/\s+/g, ' ').trim(); if (!key || seen.has(kind + '|' + key)) return; seen.add(kind + '|' + key); out.push({ kind, key, rule }) }
    const bm = before.colmap || {}, am = after.colmap || {}
    Object.keys(am).forEach((h) => { if (am[h] && bm[h] !== am[h]) add('col', h, { f: am[h] }) })
    const bk = S(before.brandName).trim() || S(before.brandCode).trim(), an = S(after.brandName).trim()
    if (bk && (after.bid ? after.bid !== before.bid : an && an.toLowerCase() !== bk.toLowerCase())) add('brandalias', bk, { b: after.bid || '', name: S(before.brandName).trim() || bk })
    const bp = before.pieces || [], ap = after.pieces || []
    bp.forEach((p, i) => {
      const q = ap[i]
      if (!q) return
      const atxt = (S(q.ptitle) + '\n' + S(q.body)).toLowerCase()
      ;(S(p.ptitle) + '\n' + S(p.body)).split('\n').forEach((l) => {
        const m = l.match(/^\s*[-*•]?\s*([A-Za-z][A-Za-z ]{0,24}?)\s*:\s*(\S.*)$/)
        if (!m) return
        const k = m[1].toLowerCase().replace(/\s+/g, ' ').trim(), rest = m[2].trim().slice(0, 20).toLowerCase()
        if (/^https?$/.test(k) || k.split(' ').length > 3 || lblField(k)) return
        if (atxt.includes(rest) && !atxt.includes(k + ':')) add('label', k, { f: 'strip' })
      })
      if (q.kind && p.kind !== q.kind) { const sn = S(q.body || q.ptitle).replace(/\s+/g, ' ').trim(); add('aiex', sn.slice(0, 30), { s: sn.slice(0, 70), k: q.kind }) }
    })
    return out
  }
  // short, varied examples from work already imported, for the AI prompt (one per kind, at most n, about 1200 characters)
  function pastExamples(tasks, n) {
    const cut = (x, k) => { x = S(x).replace(/\s+/g, ' ').trim(); return x.length > k ? x.slice(0, k - 1).trimEnd() + '…' : x }
    const items = []
    ;(tasks || []).forEach((x) => {
      if (!x) return
      if (x.pieces) {
        const po = x.pieces.find((p) => p.kind === 'post'), cs = x.pieces.filter((p) => p.kind === 'comment'), first = po || cs[0]
        if (!first) return
        items.push({ kind: po ? (cs.length ? 'post+' : 'post') : x.reply ? 'reply' : 'comment', sub: x.sub, thread: x.thread, title: po && po.ptitle, body: first.body, code: x.code || first.code || x.label, comments: cs.filter((c) => c !== first).map((c) => c.body) })
      } else if (x.kind) items.push({ kind: x.kind === 'reply' || x.reply ? 'reply' : x.kind, sub: x.sub, thread: x.thread, title: x.title || x.ptitle, body: x.body, code: x.code, comments: x.comments || [] })
    })
    const ok = items.filter((x) => S(x.body || x.title).trim())
    const want = ['post', 'comment', 'reply', 'post+'], parts = [], used = new Set()
    for (const k of want) {
      if (parts.length >= (n == null ? 4 : n)) break
      const c = ok.filter((x) => x.kind === k).sort((a, b) => (S(a.body).length < 20 ? 999 : S(a.body).length) - (S(b.body).length < 20 ? 999 : S(b.body).length)).find((x) => !used.has(S(x.sub).toLowerCase()) || k !== 'post') || ok.find((x) => x.kind === k)
      if (!c) continue
      used.add(S(c.sub).toLowerCase())
      const lab = { post: 'new post', comment: 'comment on a thread', reply: 'reply to a comment', 'post+': 'new post with comments under it' }[k]
      const bits = []
      if (c.code) bits.push('code ' + cut(c.code, 20))
      if (c.sub) bits.push('r/' + cleanSub(c.sub))
      if (c.thread && k !== 'post' && k !== 'post+') bits.push(cut(c.thread, 90))
      if (c.title) bits.push('title "' + cut(c.title, 80) + '"')
      bits.push((k === 'post' || k === 'post+' ? 'body "' : 'text "') + cut(c.body, 160) + '"')
      if (k === 'post+') (c.comments || []).slice(0, 2).forEach((m, i) => bits.push('comment ' + (i + 1) + ' "' + cut(m, 100) + '"'))
      parts.push('Example (' + lab + '): ' + bits.join(' | '))
    }
    let out = parts.join('\n')
    while (out.length > 1200 && parts.length > 1) { parts.pop(); out = parts.join('\n') }
    return out.length > 1200 ? out.slice(0, 1199) + '…' : out
  }
  // true when the free reading is good enough that the AI is not needed
  function confident(tasks, src) {
    if (!tasks || !tasks.length) return false
    const BADFLAG = ['check', 'needlink', 'empty']
    for (const t of tasks) {
      if (!t.pieces || !t.pieces.length || t.guess) return false
      if ((t.flags || []).some((f) => BADFLAG.includes(f.k))) return false
      const po = t.pieces.find((p) => p.kind === 'post')
      if (!po && !RTHREAD.test(t.thread || '')) return false
      for (const p of t.pieces) {
        if (p.kind !== 'post' && p.kind !== 'comment') return false
        if (!S(p.body).trim() && !(p.kind === 'post' && S(p.ptitle).trim())) return false
        if (LBLSTRIP.test(S(p.body)) || LBLSTRIP.test(S(p.ptitle))) return false
        if (isNoteSentence(p.body)) return false
      }
    }
    if (src != null && S(src).trim() && leftover(tasks, src).length) return false
    return true
  }

  const IMPX = { cleanSubs, RTHREAD, RURL, RMEDIA, MAXP, normLink, linksIn, threadIn, isReplyLink, subOfLink, stream, findSpan, nz, clean, parseDue, blocks, split, taskAsk, doneAsk, parseJson, fromAI, parseText, textLabels, lblField, LBL, IF, colGuess, rowsToTasks, sheetsToTasks, rowsText, learnFix, pastExamples, confident, applyCode, pullNotes, stripLead, verify, leftover, vet, place, dupes, blocking, needsLook, kindOf, summary, examples, newTask }
  root.IMPX = IMPX
  if (typeof module !== 'undefined' && module.exports) module.exports = IMPX
})(typeof window !== 'undefined' ? window : globalThis)
