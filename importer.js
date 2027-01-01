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
  function newTask(o) { return Object.assign({ replyTo: '', label: '', num: '', sub: '', thread: '', pieces: [], flags: [], brandName: '', due: '', dueText: '', note: '', media: [], reply: false }, o || {}) }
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
  // ---------- reports made by tools ("Reddit Opportunities Report", lead lists, monitoring alerts, exported PDFs) ----------
  // Each item has a post link, facts about it (why it was chosen, score, upvotes...) and a suggested reply. Only the reply is the comment:
  // the reasons go into the note for the writer, and page headers, footers, buttons and dates are left out. Read by structure:
  // labels are known by meaning, and a label nobody listed is known because the same words come back in every item.
  const R_ADJ = '(?:the|your|our|a|an|my|full|final|ready|ready[- ]to[- ](?:post|use|paste|go)|copy[- ]ready|copy[- ]paste|suggested|suggestion|recommended|proposed|draft|drafted|generated|ai|ai[- ](?:generated|written|drafted|suggested)|sample|example|possible|best|natural|helpful|tailored|custom|personali[sz]ed|optimi[sz]ed|reddit|engagement|public|short|long|main|alternative|alternate|first|second|third|fourth|brand|branded|expert|value[- ]first|non[- ]promotional|soft|promotional|written|approved|complete|actual)'
  const R_REPLY = new RegExp('^(?:' + R_ADJ + '\\s+)*(?:(?:reply|response|answer|comment|draft)|(?:' + R_ADJ + '\\s+)(?:replies|text|copy|message|content|wording|script|post reply|post comment))(?:\\s+(?:draft|text|copy|idea|suggestion|option|version|content|template|body|to\\s+(?:post|use|paste|leave|copy|submit)|for\\s+(?:this|the)\\s+(?:thread|post|discussion|conversation|user)|generated|below))*(?:\\s*#?\\s*(?:\\d{1,2}|[a-e]))?(?:\\s*[(\\[][^)\\]]{1,60}[)\\]])?$', 'i')
  const R_SAY = /^(?:what (?:to|you (?:can|could|should)) (?:say|post|write|reply|comment)|how (?:to|you (?:can|could|should)) (?:reply|respond|answer)|(?:say|post|paste|use|copy|write|reply with|respond with|comment with|copy and paste)(?: and (?:post|paste))? (?:this|the following|these words)(?: (?:reply|comment|response|text|answer))?|here(?:'|’)?s (?:the|a|your) (?:suggested |draft |sample )?(?:reply|comment|response|answer))$/i
  const R_OP = /^(?:(?:the )?original (?:post|thread|question|comment|content|text|poster|message)(?: (?:text|content|body|title|summary|excerpt))?|op(?:'s|’s)?(?: (?:post|question|text|comment|message|asks?|says?))?|(?:thread|post|user(?:'s|’s)?) (?:content|text|question|message|body|summary|excerpt|preview|snippet|description|context|details|stats|age|date|author|score|type|flair|status)|excerpt|snippet|preview|quote|what (?:they|the user|op|the poster) (?:asks?|asked|said|says|wants?|needs?|is asking))$/i
  const R_STRONG = /^(?:why|reason|reasoning|rationale|relevance|relevancy|relevant|fit|brand fit|match|intent|sentiment|opportunity|confidence|priority|risk|upvotes?|score|engagement|generated|exported|discovered|found|matched|keywords?|summary|context|analysis|insight|visibility|buyer|purchase|lead)\b/i
  const R_WHY = /^(?:why|reason|rationale|relevan|opportunity|fit|brand fit|context|justification|explanation|match|analysis|summary|buyer intent)/i
  const R_AFTER = /^(?:tips?|posting tips?|next steps?|best time|when to post|notes?|warnings?|important|follow[- ]?up|metrics|tone|account|recommended account|cta|disclaimer|guidelines?|rules?|status|date|posted|author|tags?|risks?)\b/i
  const R_META = /^(?:why|reason|reasoning|rationale|relevance|relevancy|relevant|fit|brand|match|matched|intent|sentiment|context|summary|overview|about|background|analysis|insights?|explanation|justification|description|details|opportunity|strategy|goal|objective|angle|approach|tone|voice|style|persona|keywords?|tags?|topics?|theme|status|state|priority|urgency|score|rating|confidence|risk|warnings?|rules?|guidelines?|upvotes?|votes?|points|comments|comment count|number of|replies|reply count|engagement|views|reach|traffic|visibility|posted|published|created|found|discovered|detected|generated|exported|updated|date|time|age|author|poster|op|user|username|category|type|kind|source|platform|channel|competitors?|mentions?|pain points?|problem|need|audience|target|buyer|purchase|lead|funnel|stage|search volume|volume|rank|ranking|google|ai|seo|difficulty|best time|when|timing|next steps?|action|actions|cta|call to action|tips?|notes?|account|karma|important|reminder|how|do|don.?t|disclaimer|store|website|product|products|company|client|language|country|location|region|flair|metrics|stats|key|expected|estimated|potential|recommended (?:account|time|approach|action|tone|next)|suggested (?:account|time|approach|action|tone|next|angle)|posting|promotion|self[- ]promo|link policy|id|ref|url status|assigned|owner|due|review|approval|what|who|where)\b/i
  const R_SUB = /^(?:(?:target|suggested|recommended|best|the)\s+)?(?:subreddit|sub|community|subreddit name|sub-?reddit)$/i
  const R_LINK = /^(?:(?:the|reddit|original|source|direct|full|target|open|view|go to|visit|see|read|reply to|reply on|comment on|respond to|answer|this|permalink to)\s+)*(?:(?:thread|post|discussion|conversation|question|opportunity|comment|reddit)\s*)?(?:(?:link|url|permalink|address)|thread|post|discussion|conversation|on reddit|in reddit|here|source)(?:\s+(?:link|url|on reddit|here))?$/i
  const R_TITLE = /^(?:(?:thread|post|discussion|question|original|reddit)\s+)*(?:title|headline|subject|question|topic)$/i
  const R_BTN = /^(?:copy(?: (?:reply|comment|text|link|response|to clipboard))?|copied!?|approve|reject|dismiss|skip|ignore|edit(?: (?:reply|comment|draft))?|regenerate|rewrite|view(?: (?:thread|post))?(?: on reddit| in reddit)?|open(?: (?:thread|post))?(?: on reddit| in reddit)?|mark as (?:done|posted|read|complete)|share|save|delete|archive|show (?:more|less)|read more|see more|expand|collapse|pending(?: review| approval)?|awaiting (?:review|approval)|approved|new|not started|draft saved)$/i
  const R_INSTR = /^(?:\(|\[|\*|note:?\s*|tip:?\s*|reminder:?\s*)*(?:(?:post|publish|submit|comment|reply|use|share)\s+(?:this\s+)?(?:from|with|using|as|via)\s+(?:a|an|your|the|one)\b.{0,80}\b(?:account|profile|karma|user)\b[^.!?\n]{0,80}|(?:edit|adjust|personali[sz]e|review|check|tweak|adapt|rewrite|customi[sz]e|read)\s+(?:this|it|the|before|and)\b.{0,90}\b(?:before (?:posting|you post|publishing)|to (?:match|fit|suit) your (?:voice|tone|style|brand))|(?:do not|don'?t|don’t|avoid|never)\s+(?:post|include|add|use|copy|paste)\b.{0,70}\b(?:links?|word for word|as[- ]is|verbatim|same account)\b[^.!?\n]{0,50}|(?:use|log ?in (?:to|with))\s+(?:your|the|an?)\s+(?:own|main|official|brand|aged|personal|other|different|second)\s+(?:\w+\s+)?account\b[^.!?\n]{0,50}|(?:it |this (?:reply|comment) )?mentions? (?:the|your) (?:store|brand|product|company|site)\b.{0,40}|(?:copy|paste)\b.{0,30}\b(?:below|this (?:reply|comment|text)).{0,30}|\d+ (?:characters|words)(?:\s*[·|,]\s*\d+ (?:characters|words))?)\s*[.!]?(?:\)|\]|\*)*$/i
  const LISTLN = /^\s*(?:[-*•▪◦·]|\d{1,2}[.)]|[a-z][.)])\s+\S/i
  const labelText = (x) => S(x).replace(/^[^A-Za-z0-9]+/, '').replace(/[\s:：—–-]+$/, '').replace(/\s+/g, ' ').trim()
  function roleOf(k, v) { // what a label means: reply | meta | sub | link | title | ''
    k = labelText(k); if (!k || k.length > 70) return ''
    if (threadIn(v) && /^\s*\S+\s*$/.test(S(v)) && (R_LINK.test(k) || R_OP.test(k) || R_TITLE.test(k) || /\b(?:thread|post|link|url|discussion)\b/i.test(k))) return 'link'
    if (R_SUB.test(k)) return 'sub'
    if (R_TITLE.test(k)) return 'title'
    if (R_OP.test(k)) return 'meta'
    if (R_LINK.test(k) && !S(v).trim() && !R_REPLY.test(k)) return 'link'
    if (R_REPLY.test(k) || R_SAY.test(k)) return /^comment$/i.test(k) && /^\s*\d+\s*$/.test(S(v)) ? 'meta' : 'reply'
    if (R_META.test(k) && k.split(' ').length <= 8) return 'meta'
    return ''
  }
  // page headers and footers of a printed or exported page, buttons and "generated by" lines
  function dropFurniture(L) {
    const norm = (l) => l.trim().toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' '), cnt = {}
    L.forEach((l) => { const n = norm(l); if (n) cnt[n] = (cnt[n] || 0) + 1 })
    const isF = L.map((l) => {
      const x = l.trim(); if (!x) return false
      if (/^(?:page\s*)?\d{1,3}\s*(?:of|\/)\s*\d{1,3}$/i.test(x) || /^page\s+\d{1,3}$/i.test(x) || /^[-–—]\s*\d{1,3}\s*[-–—]$/.test(x)) return true
      if (/^\d{1,4}[\/.-]\d{1,2}[\/.-]\d{2,4},?\s+\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*[AP]\.?M\.?)?(?:\s+\S.*)?$/i.test(x) && (/\s[AP]\.?M\.?\s+\S/i.test(x) || cnt[norm(l)] > 1 || x.length < 26)) return true
      if (/^(?:https?:\/\/)\S+(?:\s+(?:page\s*)?\d{1,3}\s*(?:\/|of)\s*\d{1,3})$/i.test(x) && !threadIn(x)) return true
      if (/^(?:https?:\/\/)\S+$/i.test(x) && !/reddit\.com|redd\.it/i.test(x) && cnt[norm(l)] > 1 && /admin|dashboard|\/app\b|\/apps\/|export|report|localhost/i.test(x)) return true
      if (/^(?:(?:report )?(?:generated|exported|created|powered|prepared|produced|made) (?:by|with|using|via|from)\b.{2,80}|©.*|copyright\b.*|confidential\b.{0,60}|all rights reserved.*)$/i.test(x)) return true
      return false
    })
    let any = 0; isF.forEach((f) => { if (f) any++ })
    const base = isF.slice(), nearF = (i) => { for (const d of [-1, 1]) { let j = i + d; while (j >= 0 && j < L.length && !L[j].trim()) j += d; if (j >= 0 && j < L.length && base[j]) return true } return false }
    const hits = {}; L.forEach((l, i) => { if (l.trim() && !base[i] && nearF(i)) hits[norm(l)] = (hits[norm(l)] || 0) + 1 })
    L.forEach((l, i) => { // a running title on every page, right next to the footer line
      const n = norm(l), x = l.trim(); if (base[i] || !x || cnt[n] < 2 || !(hits[n] >= 2) || hits[n] < (cnt[n] > 3 ? cnt[n] - 1 : cnt[n]) || !nearF(i) || threadIn(l) || x.length > 90 || LISTLN.test(l) || /[.!?,;:]$/.test(x)) return
      if (!roleOf(l) && !/^\/?r\//i.test(x)) isF[i] = true
    })
    const out = []
    L.forEach((l, i) => { if (isF[i]) { if (out.length) out[out.length - 1] = { t: out[out.length - 1].t, brk: true }; return } out.push({ t: l, brk: false }) })
    // a page break in the middle of a sentence: no empty line there
    for (let i = 1; i < out.length; i++) if (out[i - 1].brk) {
      let a = i - 1, b = i; while (a >= 0 && !out[a].t.trim()) a--; while (b < out.length && !out[b].t.trim()) b++
      if (a >= 0 && b < out.length && b - a > 1 && /[a-z0-9,’'"-]$/i.test(out[a].t.trim()) && /^[a-z]/.test(out[b].t.trim())) { out.splice(a + 1, b - a - 1); i = a + 1 }
    }
    return { lines: out.map((o) => o.t), dropped: any }
  }
  // lines broken by the width of a PDF page are put back together; real paragraphs and lists stay apart
  function docWrap(L) {
    let w = 0, n = 0; const len = []
    L.forEach((l, i) => { const x = l.trim(), y = S(L[i + 1]).trim(); if (x.length > 45 && x.length < 190 && y && !/^https?:|reddit\.com/i.test(y) && !/reddit\.com/i.test(x) && /[a-z0-9,;’'&(-]$/i.test(x) && /^[a-z(]/.test(y)) { w++; len.push(x.length) } if (x.length > 200) n++ })
    if (!w || n > w) return 0
    len.sort((p, q) => p - q); return len[Math.floor(len.length * 0.2)]
  }
  function unwrap(text, width) {
    if (!width) return text
    const L = S(text).split('\n'), out = []
    L.forEach((l) => {
      const x = l.trim(), p = out.length ? out[out.length - 1] : ''
      if (out.length && x && p.trim() && !LISTLN.test(l) && (!/:$/.test(p.trim()) || /^[a-z(]/.test(x))) {
        const lastLn = p.split('\u0001').pop()
        if (lastLn.length >= width * 0.8 || (/^[a-z(]/.test(x) && !/[.!?…:]["”’)]*$/.test(p.trim()) && lastLn.length > 12)) { out[out.length - 1] = p + '\u0001' + x; return }
      }
      out.push(l.replace(/\s+$/, ''))
    })
    return out.join('\n').replace(/-\u0001(?=[a-z])/g, '-').replace(/\u0001/g, ' ')
  }
  const R_HEAD = /^\s*(?:#+\s*)?(?:[^\w\s"'“‘(\[<]+\s*)?(?:(reddit (?:opportunity|thread|post|lead)|opportunity|thread|post|lead|result|item|task|mention|conversation|discussion|match|idea|suggestion|alert|recommendation|target|hit|finding|entry|case)\s*)?(?:#|no\.?\s*)?(\d{1,3})(?:\s*(?:of|\/)\s*\d{1,3})?\s*([.):|\]\-–—]*)\s*(.*)$/i
  function headOf(l) { const m = S(l).match(R_HEAD); if (!m) return null; if (!m[1] && !m[3] && !/^\s*#\s*\d/.test(l)) return null; if (!m[1] && /^\d/.test(m[4]) && !/^\s*\d+[.)]\s/.test(l)) return null; return { n: +m[2], w: S(m[1]).toLowerCase() || (/^\s*#\s?\d/.test(l) ? '#' : ''), rest: S(m[4]).trim() } }
  const cutDate = (x) => S(x).replace(/\s*[(|·–—-]?\s*\b(?:generated|found|posted|created|added|discovered|updated|detected)\s*(?:on|:)?\s+(?:[A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s*\d{2,4}|\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}|\d+\s*\w+\s+ago|today|yesterday)\s*\)?\s*$/i, '').trim()
  function reportPlan(src, learned, opt) {
    if (!RTHREAD.test(src)) return null
    // one label or link per line: "Subreddit: r/x Thread: https://...", "| Score | 87 |", "[Title](https://reddit...)"
    let s = S(src).replace(/\r/g, '').replace(/\f/g, '\n').replace(/[\u200b\u200e\u200f\ufeff]/g, '').replace(/\u00a0/g, ' ').replace(/\*\*|__/g, '').replace(/^\s*```.*$/gm, '')
      .replace(/\[([^\[\]\n]{0,300}(?:\[[^\]\n]{1,40}\][^\[\]\n]{0,300})?)\]\((https?:\/\/[^\s)]*reddit\.com\/r\/[^\s)]+)\)/gi, (a, t, u) => /reddit\.com/.test(t) || roleOf(t) === 'link' ? '\n' + u + '\n' : t + '\n' + u + '\n')
      .replace(/^[ \t]*\|[ \t]*([^|\n]{2,60}?)[ \t]*\|[ \t]*([^|\n]*?)[ \t]*\|?[ \t]*$/gm, (a, k, v) => /^[-: ]+$/.test(k) ? '' : k.replace(/:$/, '') + ': ' + v)
      .replace(/^([^\t\n]{2,40}?):?\t+([^\t\n]+)$/gm, (a, k, v) => roleOf(k, v) ? k + ': ' + v : a)
      .replace(/^(.*?reddit\.com\/r\/\S+\/comments\/\S+)[ \t]+(?=\S)/gim, '$1\n')
    s = s.split('\n').map((l) => l.length < 400 && /reddit\.com\/r\/|(?:^|\s)\/?r\/\w/i.test(l) && /:/.test(l) ? l.replace(/(:[ \t]*\S[^\n]*?)[ \t]+(?:[·|•][ \t]*)?(?=(?:thread|post|link|url|subreddit|thread link|post link|thread url|post url|permalink|upvotes|comments|score|author|posted|source)[ \t]*:[ \t]*\S)/gi, '$1\n') : l).join('\n')
    const F = dropFurniture(s.split('\n')), L = F.lines.filter((l) => !R_BTN.test(labelText(l)) || roleOf(l) === 'reply' && !/^copy\b/i.test(labelText(l)))
    // the label of every line, and how often each label comes back
    const wide = docWrap(L)
    const after = (i) => { for (let j = i + 1; j <= i + 2 && j < L.length; j++) if (S(L[j]).trim()) return threadIn(L[j]) && /^\s*\S+\s*$/.test(L[j]) ? L[j] : ''; return '' }
    const seen = {}, lab = L.map((l, i) => {
      const x = l.trim(); if (!x || WA.test(l)) return null
      const c = x.match(/^([^:：\n]{2,70}?)\s*[:：]\s*(.*)$/), u = threadIn(x)
      if (LISTLN.test(l) && !u && !(c && roleOf(c[1], c[2]))) return null
      if (c && !/^https?$/i.test(c[1]) && !/https?$/i.test(c[1])) { const k = labelText(c[1]); if (!k || k.split(' ').length > 9 || /[.!?]\s/.test(c[1])) return null; const o = { k: k.toLowerCase().replace(/\d+/g, '#'), role: roleOf(k, S(c[2]).trim() ? c[2] : after(i)), v: c[2], colon: true }; if (!o.role && !/^[A-Z0-9]/.test(k)) return null; seen[o.k] = (seen[o.k] || 0) + 1; return o }
      if (u || x.length > 70 || /[.!,;]$/.test(x) || headOf(l) && !roleOf(x)) return null
      const k = labelText(x), role = roleOf(k, after(i)), n = k.split(' ').length
      if (n > 7 || /^\/?r\//i.test(x) || (wide && role !== 'reply' && /^[a-z]/.test(x) && S(L[i - 1]).trim().length >= wide * 0.8)) return null
      const dash = !role && x.match(/^(.{3,40}?)\s+[—–|-]\s+(.+)$/), r2 = dash ? roleOf(dash[1]) : ''
      const o = { k: (r2 ? labelText(dash[1]) : k).toLowerCase().replace(/\d+/g, '#'), role: role || r2, v: r2 === 'meta' ? dash[2] : '', colon: false }; if (!/^[A-Z0-9]/.test(k) && !role) return null
      seen[o.k] = (seen[o.k] || 0) + 1; return o
    })
    // a line that only happens to begin with such words, because the page was too narrow: "...the first week. / Why this works: you..."
    const clean = {}, tight = (i) => !!wide && S(L[i - 1]).trim().length >= wide * 0.8 && !!lab[i] && !!S(lab[i].v).trim()
    lab.forEach((o, i) => { if (o && !tight(i)) clean[o.k] = (clean[o.k] || 0) + 1 })
    // the lines with a post link
    const link = L.map((l, i) => { const u = threadIn(l); if (!u) return ''; const rest = words(l.replace(/\S*reddit\.com\/\S*/i, ' ').replace(/^[^:]{0,60}:/, ' ')); return rest.length <= 3 || (lab[i] && lab[i].role === 'link') || headOf(l) ? u : '' })
    const at = []; link.forEach((u, i) => { if (u && !(at.length && link[at[at.length - 1]] === u)) at.push(i) })
    if (!at.length) return null
    const real = (i, inReply) => { // is the label on line i really a label here?
      const o = lab[i]; if (!o || /^(?:full )?(?:disclosure|disclaimer)$/.test(o.k)) return ''
      // one item: its reason was already given, so "Why this works: ..." inside the reply is part of the reply
      if (at.length < 2 && inReply && o.role === 'meta' && S(o.v).trim() && /^why\b/.test(o.k) && lab.slice(0, i).some((p) => p && p.role === 'meta' && R_WHY.test(p.k))) return ''
      const full = tight(i)
      if (full && (at.length < 2 ? inReply && !(R_AFTER.test(o.k) && /[.!?]$/.test(S(L[i - 1]).trim())) : (clean[o.k] || 0) < at.length * 0.6 && seen[o.k] < at.length * 0.9)) return ''
      const often = seen[o.k] >= (at.length < 2 ? 1 : Math.max(2, at.length * 0.5)), strong = R_STRONG.test(o.k)
      if (o.role) { if (o.role === 'link' && !o.colon && !link.slice(i + 1, i + 3).some(Boolean)) return ''; if (!inReply) return o.colon || often || strong || o.role === 'reply' ? o.role : ''; return (at.length > 1 ? often : strong || R_AFTER.test(o.k) || (o.role === 'meta' && !S(o.v).trim() && o.colon) || (o.role !== 'meta' && !(/^(?:answer|comment|reply|response|draft)$/.test(o.k) && o.v))) ? o.role : '' }
      return at.length > 1 && o.k.split(' ').length <= 6 && seen[o.k] >= 2 && seen[o.k] >= at.length * 0.6 && (!inReply ? o.colon || !S(L[i - 1]).trim() || (seen[o.k] >= at.length && (/[.!?]$/.test(S(L[i - 1]).trim()) || link[i - 1] || (lab[i - 1] && lab[i - 1].colon && lab[i - 1].role))) : seen[o.k] >= at.length && !full && words(o.v).length <= 4 && !/^disclosure$/.test(o.k)) ? 'other' : ''
    }
    const reporty = L.some((l, i) => lab[i] && lab[i].role === 'meta' && R_STRONG.test(lab[i].k)) || F.dropped >= 2 || lab.some((o) => o && o.role === 'meta' && seen[o.k] >= 2 && at.length > 1)
    const hasReply = lab.some((o) => o && o.role === 'reply')
    if (!reporty && !(hasReply && (wide || lab.some((o) => o && o.role === 'reply' && (o.colon ? R_SAY.test(o.k) && !lblField(o.k, learned, 'some words here') : !NCL.test(o.k) && !NCV.test(o.k))) || (at.length > 1 && lab.filter((o) => o && o.role === 'reply' && seen[o.k] >= at.length).length === at.length && !L.some((l) => /^\s*(?:#+\s*)?(?:task|step|item)\s*#?\s*\d/i.test(l))) || F.dropped || L.length < F.lines.length || /^[ \t]*\|.*reddit\.com\/r\//im.test(src) || L.some((l) => R_INSTR.test(l.trim()) || (headOf(l) && headOf(l).rest.length > 3 && !/^\(?\/?r\/\w+\)?$/i.test(headOf(l).rest)))))) return null
    // where each item starts: numbered headings that each own a link, else the first label after the reply before it
    const heads = []; let want = null, from = 0
    // the r/name line that stands just above belongs to the item too
    const upSub = (q, lo) => { let b = q; while (b - 1 > lo && !L[b - 1].trim()) b--; return b - 1 > lo && /^\s*\/?r\/\w+\s*$/i.test(L[b - 1]) ? b - 1 : q }
    const firstReply = L.findIndex((l, i) => real(i, false) === 'reply'), linkLast = firstReply >= 0 && firstReply < at[0]
    const inList = (i) => { const h = headOf(L[i]), p = i + 1 < L.length && headOf(L[i + 1]), q = i > 0 && headOf(L[i - 1]); return !h.w && ((p && !p.w && p.n === h.n + 1) || (q && !q.w && q.n === h.n - 1)) }
    const near = (i) => { let n = 0; for (let j = i + 1; j < L.length && n < 4; j++) { if (!L[j].trim()) continue; n++; if (link[j] || (lab[j] && lab[j].role)) return true } return !!link[i] }
    const cand = L.map((l, i) => (lab[i] && lab[i].role && lab[i].colon && lab[i].v && !/^\s*(?:#+\s*)?\d/.test(l) && !headOf(l) ? null : headOf(l) && !inList(i) ? headOf(l) : null))
    for (let a = 0; a < at.length; a++) {
      const lo = heads.length ? Math.max(heads[heads.length - 1] + 1, from) : 0; let best = -1, soft = -1
      for (let i = lo; i <= at[a]; i++) if (cand[i] && (want == null ? cand[i].n <= 1 || a === 0 : cand[i].n === want) && (!heads.length || cand[i].w === cand[heads[0]].w)) { let rp = false; for (let q = lo; q < i; q++) if (real(q, false) === 'reply') { rp = true; break } if (!rp) soft = i; if (near(i)) { best = i; if (want == null) break } }
      const h = best >= 0 ? best : soft; if (h < 0) break
      heads.push(h); want = cand[h].n + 1; from = at[a] + 1
    }
    let starts
    if (heads.length === at.length) starts = heads
    else {
      starts = [0]
      // the next line with the label the first item begins with (it can come twice in one item, before the link)
      const startAt = (f0, q, a) => { const k0 = lab[f0].k, c0 = lab.filter((o, i) => o && o.k === k0 && i >= f0 && i <= at[0]).length, hit = []; for (let i = q; i <= at[a]; i++) if (lab[i] && lab[i].k === k0) hit.push(i); return hit.length ? hit[Math.max(0, hit.length - c0)] : q }
      for (let a = 1; a < at.length; a++) {
        if (linkLast) { starts.push(at[a - 1] + 1); continue }
        let r = -1; for (let i = at[a - 1] + 1; i < at[a]; i++) if (real(i, false) === 'reply') { r = i; break }
        if (r < 0) { // no known word for the reply: the label every item begins with
          const f0 = lab.findIndex((o, i) => o && i <= at[0] && seen[o.k] >= at.length * 0.6 && real(i, false)); let q = at[a - 1] + 1
          if (f0 >= 0) q = startAt(f0, q, a)
          starts.push(upSub(q, at[a - 1])); continue
        }
        let j = r + 1; while (j < at[a] && !/^\s*[-=_*]{3,}\s*$/.test(L[j]) && !['meta', 'sub', 'link', 'title', 'other'].includes(real(j, true)) && !/^\s*\/?r\/[A-Za-z0-9_]+\s*$/i.test(L[j])) j++
        // facts that come after the reply still belong to the item before, when the first item of the list does not start with them
        const first = lab.findIndex((o, i) => o && i <= at[0] && seen[o.k] >= at.length * 0.6 && ['meta', 'sub', 'link', 'title', 'other'].includes(real(i, false)))
        if (first >= 0) j = startAt(first, j, a)
        const up = (q) => { while (q - 1 > r + 1 && L[q - 1].trim() && (/^\s*\/?r\/\w+\s*$/i.test(L[q - 1]) || (headOf(L[q - 1]) && headOf(L[q - 1]).w) || (S(L[q - 2]).trim() === '' && L[q - 1].trim().length < 200 && !LISTLN.test(L[q - 1]) && !/[.]$/.test(L[q - 1].trim())))) q--; return q }
        starts.push(upSub(up(j), r + 1))
      }
    }
    const width = wide, tasks = [], parts = []
    for (let a = 0; a < at.length; a++) {
      const lo = starts[a], hi = a + 1 < starts.length ? starts[a + 1] : L.length
      const h = heads.length === at.length ? headOf(L[lo]) : null
      const t = newTask({ thread: link[at[a]], report: true }); if (h) { t.num = String(h.n); t.label = 'Task ' + h.n } if (isReplyLink(t.thread)) t.reply = true
      const sec = []; let cur = { role: h ? 'title' : 'other', k: '', t: h && h.rest && !threadIn(h.rest) ? [h.rest] : [] }; sec.push(cur)
      for (let i = h ? lo + 1 : lo; i < hi; i++) {
        const l = L[i], inR = cur.role === 'reply'
        if (i === at[a] || (link[i] && link[i] === t.thread)) { cur = { role: 'other', k: '', t: [] }; sec.push(cur); continue }
        if (/^\s*[-=_*]{3,}\s*$/.test(l)) { if (inR) { cur = { role: 'other', k: '', t: [] }; sec.push(cur) } continue }
        const sm = l.trim().match(/^\/?r\/([A-Za-z0-9_]{2,21})\/?$/i); if (sm && !inR) { if (!t.sub) t.sub = sm[1]; if (cur.role === 'title') { cur = { role: 'other', k: '', t: [] }; sec.push(cur) } continue }
        const r = real(i, inR)
        if (r) {
          const o = lab[i]
          if (r === 'sub') { if (S(o.v).trim() && !t.sub) t.sub = cleanSubs(/^\/?r\//i.test(S(o.v).trim()) ? o.v : 'r/' + S(o.v).trim().split(/\s/)[0]); cur = { role: S(o.v).trim() ? 'other' : 'sub', k: o.k, t: [] } }
          else cur = { role: r, k: o.k, t: S(o.v).trim() ? [o.v] : [] }
          sec.push(cur); continue
        }
        if (cur.role === 'sub' && l.trim()) { if (!t.sub) t.sub = cleanSubs(/^\/?r\//i.test(l.trim()) ? l : 'r/' + l.trim()); cur = { role: 'other', k: '', t: [] }; sec.push(cur); continue }
        cur.t.push(l)
      }
      parts.push({ t, sec })
    }
    const txt = (x) => unwrap(x.t.join('\n').replace(/^\s*\n|\s+$/g, ''), width).trim()
    // no known word for the reply in any item: the label that every item has, the last one of them (the longest when equal)
    let own = ''
    if (!parts.some((p) => p.sec.some((x) => x.role === 'reply'))) {
      const c = {}; parts.forEach((p) => p.sec.forEach((x, i) => { if (x.role === 'other' && x.k && words(txt(x)).length >= 4) { const o = c[x.k] || (c[x.k] = { n: 0, at: 0, len: 0 }); o.n++; o.at += i / p.sec.length; o.len += txt(x).length } }))
      const ks = Object.keys(c).filter((k) => parts.length > 1 && c[k].n >= parts.length * 0.8); ks.sort((x, y) => (c[y].at / c[y].n - c[x].at / c[x].n) || c[y].len - c[x].len); own = ks[0] || ''
    }
    for (const { t, sec } of parts) {
      if (own) sec.forEach((x) => { if (x.role === 'other' && x.k === own) x.role = 'reply' })
      let rs = sec.filter((x) => x.role === 'reply' && txt(x))
      if (!rs.length) { // no known word for the reply: the longest text of a label that comes back in every item, else the words after the link
        const pool = sec.filter((x) => x.role === 'other' && words(txt(x)).length >= 8), kk = pool.filter((x) => x.k); const best = (kk.length ? kk : pool.slice(-1)).sort((x, y) => txt(y).length - txt(x).length)[0]
        if (best) { best.role = 'reply'; rs = [best]; if (at.length < 2 || !best.k) t.flags.push({ k: 'check', m: 'The report does not say which words are the reply. Check it.' }) }
      }
      const notes = []
      rs.forEach((x) => {
        let ls = x.t.slice(); while (ls.length && !ls[0].trim()) ls.shift()
        for (let g = 0; g < 3 && ls.length; g++) { // a line for the poster before the words ("Post from an account with some karma")
          let n = 1, line = ls[0].trim(); if (!R_INSTR.test(line) && ls[1] && R_INSTR.test(line + ' ' + ls[1].trim())) { n = 2; line += ' ' + ls[1].trim() }
          if (!R_INSTR.test(line)) break
          notes.push(line); ls = ls.slice(n); while (ls.length && !ls[0].trim()) ls.shift()
        }
        while (ls.length && (!ls[ls.length - 1].trim() || R_INSTR.test(ls[ls.length - 1].trim()))) { const z = ls.pop().trim(); if (z && !/^\d/.test(z)) notes.push(z) }
        if (ls.filter((l) => l.trim()).length && ls.every((l) => !l.trim() || /^\s*>/.test(l))) ls = ls.map((l) => l.replace(/^\s*>\s?/, ''))
        const r = pullNotes(unwrap(ls.join('\n'), width)); if (r.note) notes.push(r.note)
        const body = unq(r.text); if (body) t.pieces.push({ kind: 'comment', body, links: [] })
      })
      const ti = sec.filter((x) => x.role === 'title').map((x) => cutDate(unwrap(x.t.filter((l) => l.trim()).join('\n'), width || 60).replace(/\s*\n\s*/g, ' '))).filter(Boolean)[0]
      const why = sec.filter((x) => x.role === 'meta' && R_WHY.test(x.k)).map(txt).filter(Boolean).sort((x, y) => y.length - x.length)[0]
      t.note = [ti && ti.length < 320 ? 'The post: ' + ti : '', why ? 'Why this post: ' + why.replace(/\s*\n\s*/g, ' ') : '', ...notes].filter(Boolean).join('\n')
      if (!t.sub) t.sub = subOfLink(t.thread)
      const tm = t.pieces.map((p) => p.body.match(/\b(?:part of|from|with|at|on|for)\s+(?:the\s+)?([A-Z][\w&'’ ]{1,30}?)\s+team\b/)).find(Boolean), bn = tm && extraBrands(opt).find((b) => S(b.name).toLowerCase() === tm[1].toLowerCase())
      if (bn) { t.brandCode = bn.code; t.brandName = S(bn.name) }
      tasks.push(t)
    }
    if (!tasks.some((t) => t.pieces.length)) return null
    return tasks
  }
  const unq = (b) => { const q = S(b).trim(), m1 = q.match(/^(["“”„«])([\s\S]*)(["“”»])$/); return m1 && !/["“”„«»]/.test(m1[2]) ? m1[2].trim() : q }
  /* ---------- posts to make: a subreddit, a title, a body and comments, written in any of the usual ways ----------
     "1. r/name", "Post 2 (r/name)", "Subreddit: name", or only "Title:" again and again; labels with a colon, a dash or alone on their line,
     small or big letters, misspelt, or left out for the title and body. Returns null when the text is not this kind of list. */
  const PL_T = '(?:(?:reddit |post |thread |suggested |draft |the )*(?:title|tittle|titel|tilte|titl|headline|heading|subject|subject line))', PL_B = '(?:(?:reddit |post |main |thread |suggested |draft |the )*(?:body|boddy|bdy|body text|post text|post content|content|text|description|self ?text|caption|copy|message)|post)', PL_C = '(?:(?:reddit |our |the |a |your |first |1st |second |2nd |third |3rd |top |seed(?:ed)? |brand |op |follow-?up |sample |suggested |draft |example |supporting |post |pinned )*(?:comments?|coments?|commnets?|commets?|comement|cmt|cmnt|reply|replies|response|answer)(?: text| copy| draft)?)'
  const PL_NUM = '(?:\\s*(?:#|no\\.?)?\\s*\\d{1,2})?(?:\\s+of\\s+\\d{1,2})?(?:\\s+(?:under|for|on)\\s+(?:(?:the|this|my|our)\\s+)?(?:post|task)(?:\\s*#?\\s*\\d{1,3})?)?', PL_PAR = '(?:\\s*[(\\[][^)\\]\\n]{1,60}[)\\]])?', PL_PRE = '^\\s*(?:[-*•·▪►>]\\s*)*(?:\\d{1,3}\\s*[.)]\\s*|[a-d]\\s*[.)]\\s*)?(?:post\\s*#?\\d{1,3}\\s*[-–—:]?\\s*)?'
  const PL_RE = [['T', PL_T], ['B', PL_B], ['C', PL_C]].map(([k, r]) => [k, new RegExp(PL_PRE + '(' + r + ')' + PL_NUM + PL_PAR + '\\s*[:：]\\s*(.*)$', 'i'), new RegExp(PL_PRE + '(' + r + ')' + PL_NUM + PL_PAR + '\\s*(?:\\s[-–—=|]+>?\\s+|[–—]\\s*|\\s*(?:->|=>|→)\\s*)(.*)$', 'i'), new RegExp(PL_PRE + '(' + r + ')' + PL_NUM + PL_PAR + '\\s*$', 'i')])
  const PL_BARE = { T: /^(?:post |reddit )?(?:title|headline|tittle|titel)$/i, B: /^(?:post |reddit )?(?:body|body text|post text|post content|boddy)$/i, C: /^(?:(?:our|the|first|second|third|top|seed|brand|suggested|op|sample|1st|2nd|3rd) )?(?:comments?|coments?|commnets?|reply|replies)$/i }
  const PL_LEAD = '(?:(?:(?:task|post|item|idea|draft|sample|option|thread|subreddit|sub|community|no\\.?|number|day|entry|topic|concept)\\s*)?[#(\\[]*\\s*(\\d{1,3})(?:\\s*(?:of|\\/)\\s*\\d{1,3})?(?:\\uFE0F?\\u20E3)?\\s*[.):\\]\\-–—|,/]*\\s*|[a-zA-Z]\\s*[.)]\\s*|[ivxIVX]{1,5}\\s*[.)]\\s*)?'
  const PL_WORD = '(?:(?:target |the )?(?:subreddit|sub|community|post(?:ing|ed)?|post idea|draft|for|in|to|on|where(?: to post)?|place)(?:\\s+(?:name|post))?\\s*[:：–—-]?\\s*){0,3}'
  const PL_SUBT = '[(\\[<"\']*(?:https?:\\/\\/)?(?:(?:www|old|new)\\.)?(?:reddit\\.com)?[\\/\\\\]?\\s?r\\s?[\\/\\\\]\\s?([A-Za-z0-9_]{2,21})\\/?[)\\]>"\']*'
  const PL_H = new RegExp('^' + PL_LEAD + PL_WORD + PL_SUBT + '(?![\\w/])\\s*(.*)$', 'i'), PL_HN = new RegExp('^(?:subreddit|sub|community|target subreddit|subreddit name)\\s*(?:#?\\s*\\d{1,3})?\\s*(?:[:：=]|\\s[-–—]\\s)\\s*[\\/\\\\]?(?:r[\\/\\\\])?([A-Za-z0-9_]{2,21})\\s*$', 'i')
  const PL_HT = /^(?:reddit\s+)?(?:task|post|item|idea|draft|sample|option|entry|concept)\s*(?:#|no\.?)?\s*(\d{1,3})(?:\s*(?:of|\/)\s*\d{1,3})?\s*[:.)\-–—]*\s*$/i, PL_HW = /^(\d{1,3})\s*[.):\-–—]\s*([A-Za-z0-9_]{3,21})\s*:?$/
  const plClean = (l) => S(l).replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\u00a0/g, ' ').replace(/^\s*(?:>\s?)+/, '').replace(/\*\*|__|`/g, '')
  const plBare = (l) => plClean(l).replace(/^\s*#{1,6}\s*(?=\D|\d+\s*[.)])/, '').replace(/^[\s=~*•·▪►●○◆■□✅👉📌🔹🔸➡️–—-]+/u, '').replace(/[\s=~*–—-]+$/, '').trim()
  function plLabel(l, short) {
    const x = plClean(l).replace(/^\s*#{1,6}\s+/, '').replace(/^[\s●◆■📌👉🔹🔸📝💬✍️🗨️]+/u, '')
    for (const [k, colon, dash, bare] of PL_RE) {
      let m = x.match(colon); if (m) return { k, w: m[1].trim().toLowerCase(), v: m[2].trim() }
      const strong = (w) => PL_BARE[k].test(w.trim())
      m = x.match(dash); if (m && strong(m[1])) return { k, w: m[1].trim().toLowerCase(), v: m[2].trim() }
      m = x.match(bare); if (m && strong(m[1])) return { k, w: m[1].trim().toLowerCase(), v: '' }
    }
    if (short) { const m = x.match(/^\s*(?:\d{1,3}\s*[.)]\s*)?([TBC])\s?\d?\s*(?:[:：]|[-–—](?=\s)|$)\s*(.*)$/i); if (m) return { k: m[1].toUpperCase(), w: m[1].toLowerCase(), v: m[2].trim() } }
    return null
  }
  function plHead(l) {
    const b = plBare(l); if (!b || b.length > 160) return null
    let m = b.match(PL_HN); if (m) return { sub: m[1], num: (b.match(/^\D*(\d{1,3})\s*[:=]/) || [])[1] || '', tail: '', sure: true }
    m = b.match(PL_H); if (m) {
      const tail = m[3].replace(/^[\s:.,;|–—\-)\]]+/, '').trim(); if (tail && plLabel(tail)) return { sub: m[2], num: m[1] || '', tail }
      if (tail && (tail.length > 70 || /[.!?]["”']?$/.test(tail) || /^[a-z]+\s+(?:is|are|was|has|have|and|or|for|to|where|because|people)\b/.test(tail) || (/^[a-z]/.test(tail) && !/^[\s:.,;|–—(\[-]/.test(m[3].trim()) && words(tail).length > 3))) return null
      return { sub: m[2], num: m[1] || '', tail: '', note: tail }
    }
    m = b.match(PL_HT); if (m) return { sub: '', num: m[1], tail: '', sure: true }
    m = b.match(PL_HW); if (m && !/^(?:title|body|comment|comments|reply|post|text)$/i.test(m[2])) return { sub: m[2], num: m[1], tail: '', weak: true }
    return null
  }
  function postPlan(src, learned, opt) {
    let L = S(src).replace(/\r/g, '').split('\n'); if (L.length < 2 && !/title/i.test(S(src))) return null
    const full0 = L.filter((l) => l.trim()); if (full0.filter((l) => /^\s*>/.test(l)).length * 2 > full0.length) L = L.map((l) => l.replace(/^\s*>\s?/, '')) // everything is quoted
    if (L.some((l) => WA.test(l)) || /\bSTEP\s*\d+\s*[:.\-–—]/i.test(S(src))) return null
    // "title: ... body: ... comment: ..." on one line: one label a line
    L = L.flatMap((l) => {
      const h = plHead(l), o = []; let x = l; if (h && h.tail) { o.push((h.num ? h.num + '. ' : '') + 'r/' + h.sub); x = h.tail }
      const a = plLabel(x); if (!a || a.k !== 'T') return o.concat(h && h.tail ? [x] : [l])
      const b = x.search(/[\s|;,]+(?:post )?(?:body|text)\s*[:：]\s*\S/i), from = b < 0 ? 0 : b + 1, c = x.slice(from).search(/[\s|;,]+(?:first |our )?(?:comment|reply)\s*\d?\s*[:：]\s*\S/i), ce = c < 0 ? -1 : from + c
      if (b < 0 && ce < 0) return o.concat([x]); const cut = (p, q) => x.slice(p, q).replace(/^[\s|;,]+|[\s|;,]+$/g, '')
      o.push(cut(0, b < 0 ? ce : b)); if (b >= 0) o.push(cut(b, ce < 0 ? undefined : ce)); if (ce >= 0) cut(ce).split(/[\s|;]+(?=(?:comment|reply)\s*\d\s*[:：])/i).forEach((y) => o.push(y)); return o
    })
    const sl = L.map((l) => { const m = plClean(l).match(/^\s*(?:\d{1,3}\s*[.)]\s*)?([TBC])\s?\d?\s*(?:[:：]|[-–—]\s|$)/i); return m ? m[1].toUpperCase() : '' }), short = sl.includes('T') && sl.includes('B') && (sl.includes('C') || sl.filter((x) => x === 'T').length > 1 || L.some((l) => (plHead(l) || {}).sub))
    const N = L.length, lb = L.map((l) => plLabel(l, short)), hd = L.map((l, i) => { if (!lb[i]) return plHead(l); const h = lb[i].k === 'B' && /^post$/.test(lb[i].w) ? plHead(l) : null; if (h && h.sub && !h.tail) { lb[i] = null; return h } return null }), hasT = lb.some((x) => x && x.k === 'T')
    if (!lb.some((x) => x && x.k === 'T') && !(hd.some(Boolean) && lb.some((x) => x && (x.k === 'C' || x.k === 'B')))) return null
    if (!lb.some((x) => x && x.k === 'T') && RTHREAD.test(S(src))) return null
    // a link to a thread that is not inside a post or comment: work on existing posts, read by the other rules
    if (L.some((l) => RTHREAD.test(l) && (/^\W*(?:https?:\/\/)?(?:[a-z]+\.)?reddit\.com\/\S+\s*$/i.test(plClean(l)) || (!plLabel(l, short) && /^[^:]{1,45}:\s*\S+\s*$/.test(plClean(l))) || /^\W*(?:https?:\/\/)?(?:[a-z]+\.)?reddit\.com\/\S+\s*$/i.test((plLabel(l, short) || {}).v || '')))) return null
    const next = (i) => { let j = i + 1; while (j < N && /^\s*(?:[=_~*-]{3,}|[-–—])?\s*$/.test(L[j])) j++; return j }
    const first = lb.findIndex(Boolean), other = (l) => { const m = plClean(l).match(/^\s*[-*•]?\s*([A-Za-z][A-Za-z0-9 #()/']{0,40}?)\s*:\s*(.*)$/); return m && !/^https?$/i.test(m[1]) ? lblField(m[1], learned, m[2]) : '' }
    // which headings are real: a list of subreddits inside a comment is not
    const shape = (l) => plClean(l).replace(/^(\s*(?:sub(?:reddit)?|community)\b[^:]*:\s*)\w+\s*$/i, '$1S').replace(/^\s*[a-z]([.)])/i, 'N$1').replace(/r\s?\/\s?\w+/i, 'S').replace(/\d+/g, 'N').trim(), shape1 = shape(L[hd.findIndex((h) => h && h.sub)] || '')
    const okH = hd.map((h, i) => {
      if (!h) return null; const j = next(i); if (h.sub && !h.sure && i && hd[i - 1] && hd[i - 1].sub) return null; if (j >= N || (hd[j] && !(h.sub ? !hd[j].sub : hd[j].sub))) return null
      if (lb[j] ? (h.weak ? lb[j].k === 'T' : true) : false) return h
      if (h.weak) return null; if (hd[j]) return h
      if (other(L[j]) && other(L[j]) !== 'ignore') return h
      if (/^(?:flair|account|karma|type|format|goal|angle|tone|status|day|date|topic|keywords?|audience|rules?|notes?|post type|time|image|media)\b[^:]{0,20}:/i.test(plBare(L[j]))) return h
      // words with no label: fine when a label comes before the next heading, and the heading is not in the middle of a text
      if (hasT) return null; let k = j; while (k < N && !lb[k] && !hd[k]) k++
      return k < N && lb[k] && lb[k].k !== 'T' && (first > i || !L[i - 1] || !L[i - 1].trim() || h.num || shape(L[i]) === shape1) && plBare(L[j]).length <= 300 ? h : null
    })
    { const e = hd.findIndex((h, i) => h && h.sub && next(i) >= N); if (e > 0 && !okH[e] && first >= 0 && okH.findIndex(Boolean) > first && shape(L[e]) === shape1) okH[e] = hd[e] } // the subreddit comes after each post: also after the last one
    const anyH = okH.some((h) => h && h.sub), items = []; let it = null, cur = null; const extra = []
    const add = () => { it = { sub: '', num: '', T: null, B: null, C: [], pre: [], ex: [] }; items.push(it); cur = null; return it }, full = () => it && (it.T != null || it.B != null || it.C.length || it.pre.some((x) => x.trim()))
    const firstH = okH.findIndex(Boolean), subLast = firstH > first && first >= 0
    for (let i = 0; i < N; i++) {
      const h = okH[i], l = lb[i]
      if (h) {
        if (subLast && !h.sub && full() && !it.sub && okH[next(i)] && okH[next(i)].sub) { it.num = it.num || h.num; continue }
        if (!it || (full() && !(subLast && h.sub && !it.sub)) || (h.num && it.num && !(h.sub && !it.sub && h.num === it.num)) || (h.sub && it.sub)) add()
        else if (subLast && full()) { it.sub = h.sub; cur = null; continue }
        if (h.sub) it.sub = h.sub; if (h.num) it.num = h.num; cur = null; continue
      }
      if (l) {
        const k = l.k
        if (k === 'T') { if (!it || it.T != null || it.C.length || (it.B != null && !it.sub)) add(); if (it.pre.some((x) => x.trim())) it.pre = []; it.T = [l.v]; cur = it.T; it.tl = i; continue }
        if (k === 'B' && (!it || it.B == null || it.C.length)) { if (it && it.B != null) { if (!okH.some(Boolean) && it.T == null) add(); else { cur && cur.push(L[i]); continue } } if (!it) add(); it.B = [l.v]; cur = it.B; continue }
        if (k === 'C') { if (!it) add(); const u = plClean(L[i]).match(/^[^:]*\b(?:under|for|on)\s+(?:the\s+)?(?:post|task)\s*#?\s*(\d{1,3})/i); if (u && +u[1] !== +(it.num || items.length)) return null // the comments of all posts are listed after the posts
          const c = [l.v]; c.pl = /s$/.test(l.w) || l.w === 'replies'; it.C.push(c); cur = c; continue }
      }
      const f = other(L[i]); if (it && f && ['brand', 'due', 'note', 'media', 'links', 'tasknum'].includes(f)) { extra.push(i); it.ex.push(plClean(L[i])); cur = f === 'note' ? it.ex : null; if (cur) it.exn = 1; continue }
      if (cur && cur === (it && it.ex) && !L[i].trim()) { cur = null; continue }
      if (cur) cur.push(L[i]); else if (it) it.pre.push(L[i])
    }
    const good = items.filter((x) => x.T != null || x.B != null || (x.C.length && x.pre.some((y) => y.trim()))); if (!good.length || (good.length < items.length && items.some((x) => x.C.length && !good.includes(x)))) return null
    if (!anyH && good.length < 2) return null
    const tidy = (a) => { const o = a.join('\n').replace(/\*\*|__/g, '').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\u00a0/g, ' ').split('\n'); while (o.length && (!o[o.length - 1].trim() || /^\s*(?:[=_~*-]{3,}|[-–—]\s*)\s*$/.test(o[o.length - 1]))) o.pop(); while (o.length && !o[0].trim()) o.shift(); return o.join('\n').replace(/[ \t]+$/gm, '').trim() }
    const outT = good.map((x, n) => {
      let title = '', body = x.B == null ? '' : tidy(x.B), guess = false
      if (x.T != null) {
        const a = x.T.slice(); while (a.length && !a[0].trim()) a.shift(); title = tidy([a.shift() || '']); let gap = false, r = []
        a.forEach((l) => { if (!l.trim()) { gap = true; r.length && r.push(l); return } if (!gap && !r.length && (x.B != null || (title.length > 45 && /^\s*[a-z(]/.test(l) && !/[.!?]["”']?$/.test(title)))) title += ' ' + l.trim(); else r.push(l) })
        const more = tidy(r); if (more) body = body ? more + '\n\n' + body : more
      } else {
        const p = tidy(x.pre).split('\n'), t0 = p[0] || ''
        if (t0 && !/^(?:flair|account|karma|type|format|goal|angle|tone|status|day|date|topic|audience)\b[^:]{0,20}:/i.test(t0)) { title = t0; const m = tidy(p.slice(1)); if (m) body = body ? m + '\n\n' + body : m }
        else if (body) { const q = body.split('\n'), rest = tidy(q.slice(1)); if (rest && q[0].length <= 300 && !q[1].trim()) { title = q[0].trim(); body = rest } }
        if (!title) guess = true
      }
      title = unq(title); body = unq(body)
      const cs = x.C.flatMap((c) => { // "Comments:" with a numbered or dashed list under it: each one is a comment
        const t = tidy(c), ls = t.split('\n'), mk = c.pl && ls[0].match(/^\s*(?:(1)\s*[.)]|([-•*]))\s+/); if (!mk) return [t]
        const o = []; let want = 1; ls.forEach((l) => { const m = l.match(mk[1] ? /^\s*(\d{1,2})\s*[.)]\s+(.*)$/ : /^\s*[-•*]\s+(.*)$/); if (m && (!mk[1] || +m[1] === want)) { o.push([mk[1] ? m[2] : m[1]]); want++ } else o[o.length - 1].push(l) }); return o.length > 1 ? o.map(tidy) : [t]
      }).map((c) => unq(c)).filter(Boolean)
      return { sub: x.sub, num: x.num || '', title, body, cs, guess, n, ex: x.ex }
    })
    if (outT.some((x) => !x.title && !x.body)) return null
    if (extra.length) return { text: null, norm: outT.map((x, i) => 'Task ' + (x.num || i + 1) + (x.sub ? ' — r/' + x.sub : '') + '\n' + x.ex.map((l) => l + '\n').join('') + (x.title ? 'Title: ' + x.title + '\n' : '') + (x.body ? 'Body: ' + x.body + '\n' : '') + x.cs.map((c) => 'Comment: ' + c).join('\n')).join('\n\n') }
    return { tasks: outT.map((x) => {
      const t = newTask({ label: x.num ? 'Task ' + x.num : '', num: x.num, sub: x.sub ? cleanSubs('r/' + x.sub) : '' }), val = (y) => { const r = pullNotes(y); if (r.note) t.note = (t.note ? t.note + '\n' : '') + r.note; return S(r.text).trim() }
      t.pieces.push({ kind: 'post', ptitle: x.title, body: val(x.body), links: [] }); x.cs.forEach((c) => t.pieces.push({ kind: 'comment', body: val(c), links: [] })); if (x.guess) t.guess = true; return t }) }
  }

  /* numbered subreddit headings ("1. r/name", "2. r/name", in order): each part is read by itself, so posts to make and
     comments on existing threads can stand in one list, also inside a chat message, also with no labels at all */
  function sectionPlan(src, opt) {
    const L = S(src).replace(/\r/g, '').split('\n').map((l) => l.replace(WA, '')), at = []
    L.forEach((l, i) => { const h = plHead(l); if (h && h.sub && !h.tail && !h.weak && /^\d{1,3}\s*[.)]/.test(plBare(l)) && !(i && (plHead(L[i - 1]) || {}).sub) && +h.num === at.length + 1 && L.slice(i + 1).some((x) => x.trim())) { const j = L.findIndex((x, k) => k > i && x.trim()), nh = plHead(L[j]); if (!(nh && nh.sub)) at.push({ i, h }) } })
    if (at.length < 2) return null
    const link = (l) => RTHREAD.test(l) && /^\s*(?:[^:]{1,45}:\s*)?\S+\s*$/.test(plClean(l)), parts = at.map((x, k) => ({ h: x.h, L: L.slice(x.i + 1, k + 1 < at.length ? at[k + 1].i : L.length) })), kind = parts.map((p) => (p.L.some(link) ? 'link' : p.L.some((l) => plLabel(l)) ? 'post' : 'plain'))
    if (!S(src).split('\n').some((l) => WA.test(l)) && !kind.includes('link') && !kind.includes('plain')) return null // all posts with labels: postPlan reads them in one go
    if (kind.includes('plain') && kind.some((k) => k !== 'plain')) return null
    const out = []
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k], n = p.h.num, sub = cleanSubs('r/' + p.h.sub), txt = p.L.join('\n').replace(/\*\*|__/g, '').trim(); if (!txt) return null
      if (kind[k] === 'plain') { const a = txt.split('\n'); out.push(newTask({ label: 'Task ' + n, num: n, sub, guess: true, pieces: [{ kind: 'post', ptitle: a[0].trim(), body: a.slice(1).join('\n').trim(), links: [] }] })); continue }
      const ts = parseText((kind[k] === 'post' ? n + '. r/' + p.h.sub + '\n' : '') + txt, opt)
      ts.forEach((t) => { if (!t.sub) t.sub = sub; if (!t.num && ts.length === 1) { t.num = n; t.label = t.label || 'Task ' + n } out.push(t) })
    }
    return out
  }
  function parseText(s, opt) {
    opt = opt || {}
    const posts = postPlan(s, opt.label, opt)
    if (posts && posts.tasks) { posts.tasks.forEach(mediaOut); return posts.tasks }
    if (posts && posts.norm) s = posts.norm
    else {
      const secs = sectionPlan(s, opt)
      if (secs) { secs.forEach((t) => { if (!t.media || !t.media.length) mediaOut(t) }); return secs }
    }
    const shaped = shapePlan(S(s).replace(/\r/g, '').replace(/\*\*|__/g, ''), opt.label)
    if (shaped) { shaped.forEach(mediaOut); return shaped }
    const rep = reportPlan(s, opt.label, opt)
    if (rep) { rep.forEach(mediaOut); return rep }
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
      if (f && !f.stop) { x.pieces.push({ kind: 'comment', body: ((f.inline ? f.inline + '\n' : '') + a.slice(1).join('\n')).trim(), links: [] }); if (f.note) x.note = (x.note ? x.note + '\n' : '') + f.note }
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
      // "Reply to" can hold a person instead of a link
      const whoCol = cols.find((c) => map[c] === 'thread' && !threadIn(r[c]) && userName(r[c]) && (/^\s*(?:\/?u(?:ser)?\/|@)/i.test(S(r[c])) || /\b(?:reply|replying|respond|responding|answer)\b.*\bto\b/i.test(c) && /[_\d-]|[a-z][A-Z]/.test(S(r[c])))), who = whoCol ? userName(r[whoCol]) : ''
      let thAll = cols.filter((c) => map[c] === 'thread' && c !== whoCol).map((c) => S(r[c]).trim()).filter(Boolean).join(' '), th = threadIn(thAll)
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
      else if (!g && kind === 'comment' && t && !ti && (!th ? !underKey : t.thread === th) && S(t.replyTo).toLowerCase() === who.toLowerCase()) tk = t
      else { tk = newTask({ label: g && isNaN(g) ? g : '', num: (g.match(/\d+/) || [''])[0], sub, thread: kind === 'comment' && th ? th : '' }); if (g) applyCode(tk, g, opt); tasks.push(tk); if (g) groups[keyOf(g)] = tk }
      if (!tk.sub) tk.sub = sub
      if (kind === 'comment' && th && !tk.pieces.some((p) => p.kind === 'post')) { tk.thread = th; if (isReplyLink(th) || who || /repl/.test(ty)) tk.reply = true; if (who) tk.replyTo = who }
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
    // a tool's report: the reasons, scores and page footers are left out on purpose, as long as every post link in it became a task
    if (tasks.length && tasks.every((t) => t.report && t.pieces.length)) { const got = new Set(tasks.map((t) => t.thread)); if (linksIn(src).filter((u) => RTHREAD.test(u)).every((u) => got.has(normLink(u)))) return [] }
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
      const sig = normLink(t.thread) + '#' + S(t.replyTo).toLowerCase() + '#' + keys.join('|')
      if (inApp) { t.flags.push({ k: 'dup', m: 'Already in the app (the same text)' }); n++ }
      else if (keys.join('').length >= 10 && seen.has(sig)) { t.flags.push({ k: 'dup', m: 'The same task is twice in this list' }); n++ }
      seen.add(sig)
    })
    return n
  }
  // "Reply to u/Name (tags u/Other):" says whose comment the text answers. Works after the free reading and after the AI.
  const userName = (x) => { const m = S(x).trim().match(/^(?:https?:\/\/(?:\w+\.)?reddit\.com)?\/?(?:u(?:ser)?\/|@)?([A-Za-z0-9_-]{3,20})\/?$/i); return m ? m[1] : '' }
  const R_TO = /^[ \t]*(?:[-*•#][ \t]*)*(?:\*\*)?(?:repl(?:y|ying)|respond(?:ing)?|answer(?:ing)?)[ \t]+to[ \t]*:?[ \t]*(?:(?:the[ \t]+)?(?:comment|reply|user)[ \t]+(?:by|from|of)[ \t]*:?[ \t]*|(?:the[ \t]+)?user[ \t]*:?[ \t]*)?(?:\*\*)?[ \t]*(?:\/?u\/|@)([A-Za-z0-9_-]{3,20})\b(?:['’]s(?:[ \t]+(?:comment|reply))?)?[ \t]*(?:\*\*)?[ \t]*(\([^)\n]*\))?[ \t]*(?:\*\*)?[ \t]*(?:[:\-–—][ \t]*(.*))?$/i
  const postIdOf = (u) => ((S(u).match(/\/comments\/([a-z0-9]+)/i) || [])[1] || '').toLowerCase()
  function attachReply(tasks, src) {
    const L = S(src).replace(/\r/g, '').split('\n'), marks = []
    L.forEach((l, i) => { const m = l.match(R_TO); if (m) marks.push({ i, who: m[1] }) })
    if (!marks.length) return tasks
    const linkAt = L.map((l) => postIdOf(threadIn(l)))
    marks.forEach((m, n) => {
      const prev = n ? marks[n - 1].i : -1, next = n + 1 < marks.length ? marks[n + 1].i : L.length
      for (let j = m.i; j > prev && !m.id; j--) m.id = linkAt[j]
      // no link of its own: the link under it, else the same post as the reply above
      if (!m.id) { const near = linkAt.slice(m.i + 1, Math.min(next, m.i + 4)).find(Boolean); m.id = near || (n ? marks[n - 1].id : '') }
      // the answer ends where the next work starts: another reply, another link, or the next numbered task
      let end = m.i + 1, own = linkAt.slice(prev + 1, m.i + 1).some(Boolean)
      for (; end < next; end++) { if (/^\s*(?:[#*]+\s*)?task\s*#?\s*\d+/i.test(L[end])) break; if (linkAt[end]) { if (own) break; own = true } }
      m.text = nz(L.slice(m.i, end).join('\n'))
    })
    const unquote = (b) => { const ls = S(b).split('\n'); return ls.some((x) => x.trim()) && ls.every((x) => !x.trim() || /^\s*>/.test(x)) ? ls.map((x) => x.replace(/^\s*>\s?/, '')).join('\n').trim() : b }
    const out = []
    ;(tasks || []).forEach((t) => {
      if (t.pieces.some((p) => p.kind === 'post') || !t.thread) { out.push(t); return }
      const id = postIdOf(t.thread), groups = [], ps = []
      // one block that holds answers to several people: cut it at each "Reply to" line
      t.pieces.forEach((p) => {
        const ls = S(p.body).split('\n'), at = ls.map((l, i) => (R_TO.test(l) ? i : -1)).filter((i) => i > 0)
        if (!at.length) { ps.push(p); return }
        const cut = [0].concat(at); cut.forEach((a, n) => { const body = ls.slice(a, cut[n + 1]).join('\n').trim(); if (body && !/^[\d.)\s*#-]*$/.test(body)) ps.push(Object.assign({}, p, { body, links: n ? [] : p.links })) })
      })
      t.pieces = ps
      t.pieces.forEach((p) => {
        const first = S(p.body).split('\n')[0], own = first.match(R_TO)
        if (own) p.body = [own[3] || '', S(p.body).split('\n').slice(1).join('\n')].filter((x) => x.trim()).join('\n').trim()
        const key = nz(unquote(p.body)).slice(0, 60)
        const m = marks.find((x) => x.id === id && key.length >= 3 && x.text.includes(key))
        const who = own ? own[1] : m ? m.who : t.replyTo || ''
        if (who) p.body = unquote(p.body)
        const g = groups.find((x) => x.who.toLowerCase() === who.toLowerCase()); if (g) g.ps.push(p); else groups.push({ who, ps: [p] })
      })
      // answers to different people are different tasks, even on one post
      groups.forEach((g, n) => { const x = n ? Object.assign({}, t, { pieces: g.ps, flags: [], media: [] }) : Object.assign(t, { pieces: g.ps }); x.replyTo = g.who; if (g.who) x.reply = true; out.push(x) })
      if (!groups.length) out.push(t)
    })
    return out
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
        if (/^\s*\d{1,3}\s*[.)]\s*\/?r\/[A-Za-z0-9_]{2,21}\s*$/m.test(S(p.body)) && /(?:^|\n)\s*\d{1,3}\s*[.)]\s*\/?r\/\w+\s*$/.test(S(p.body))) return false // ends with the heading of the next one: two tasks were joined
      }
    }
    if (src != null && S(src).trim() && leftover(tasks, src).length) return false
    return true
  }

  const IMPX = { attachReply, userName, cleanSubs, RTHREAD, RURL, RMEDIA, MAXP, normLink, linksIn, threadIn, isReplyLink, subOfLink, stream, findSpan, nz, clean, parseDue, blocks, split, taskAsk, doneAsk, parseJson, fromAI, parseText, textLabels, lblField, LBL, IF, colGuess, rowsToTasks, sheetsToTasks, rowsText, learnFix, pastExamples, confident, applyCode, pullNotes, stripLead, verify, leftover, vet, place, dupes, blocking, needsLook, kindOf, summary, examples, newTask }
  root.IMPX = IMPX
  if (typeof module !== 'undefined' && module.exports) module.exports = IMPX
})(typeof window !== 'undefined' ? window : globalThis)
