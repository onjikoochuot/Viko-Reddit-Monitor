/* RMF: makes the PDF, Word and text files of the whole app from one simple list of blocks.
   PDF: real fonts inside the file (Latin, Greek, Cyrillic, Vietnamese), so the text can be selected, searched and copied on any computer.
        Letters those fonts do not have (emoji, Chinese, Arabic...) are drawn, and still copy as the right characters.
   Word: a real .docx with headings, lists, tables, links and page numbers.
   Text: the same content in plain words, without any formatting marks.
   Text written on Reddit (kind 'md') is read the way Reddit shows it: bold, lists, quotes, tables and links, never the raw marks.

   Block kinds
     h1, h2 (n: number, id: bookmark), h3 | p (plain text, links become links) | raw (exactly as written) | m (small grey) | md (Reddit text)
     a (link: t, u) | img (im, u, t) | toc (rows: {n, t, s, id}) | cm (a comment: a, s, t, hl, plain) | box (label, t: text to copy, exactly as written)
     table (head, rows, w: widths, link: column with a link, tone) | tiles (rows: [label, number, tone]) | bars (rows: [[n, tone], ...], from, to, t)
     sep (next item: a line, or a new page when little room is left) | br (new page) */
(function () {
  'use strict'
  const enc = new TextEncoder()
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#x2F': '/', '#x200B': '', '#8203': '', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }
  // &amp; and its friends, also when written twice (&amp;#x200B;)
  const un = (t) => { let s = String(t == null ? '' : t); for (let i = 0; i < 2 && /&[#a-z0-9]{2,8};/i.test(s); i++) s = s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, k) => { if (k in ENT) return ENT[k]; if (k.toLowerCase() in ENT) return ENT[k.toLowerCase()]; if (k[0] !== '#') return m; const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1); return n > 31 && n < 0x110000 && !(n >= 0xD800 && n < 0xE000) ? String.fromCodePoint(n) : '' }); return s }
  const tidy = (t) => String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200E\u200F\u2028\u2029\u2060\uFEFF\uFFFE\uFFFF\u00AD]/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1').normalize('NFC')
  const clean = (t) => tidy(un(t))

  /* ---------- Reddit text -> blocks of runs. A run: { t, b, i, s, c, u } (text, bold, italic, struck, code, link) ---------- */
  const URL_RE = /https?:\/\/[^\s<>"'\]`]+/g
  const trimUrl = (u) => { let e = u.length; while (e && /[.,;:!?*_~|]/.test(u[e - 1])) e--; let x = u.slice(0, e); while (/\)$/.test(x) && (x.match(/\(/g) || []).length < (x.match(/\)/g) || []).length) x = x.slice(0, -1); return x }
  function autolink(t, st) { const o = []; let i = 0; for (const m of t.matchAll(URL_RE)) { const u = trimUrl(m[0]); if (u.length < 10) continue; if (m.index > i) o.push(Object.assign({}, st, { t: t.slice(i, m.index) })); o.push(Object.assign({}, st, { t: u, u })); i = m.index + u.length } if (i < t.length) o.push(Object.assign({}, st, { t: t.slice(i) })); return o }
  const ESC = /\\([\\`*_{}[\]()#+\-.!>~^|&<"'/])/g, PRIV = 0xE000
  function inline(t, st) {
    st = st || {}; const hold = []
    if (!st.k) { t = t.replace(ESC, (m, c) => { hold.push(c); return String.fromCharCode(PRIV + c.charCodeAt(0)) }); t = t.replace(/>!([\s\S]+?)!</g, '$1').replace(/\^\(([^)\n]*)\)/g, '$1').replace(/\^(?=[^\s^])/g, '') }
    const s2 = Object.assign({}, st, { k: 1 }), back = (x) => x.replace(/[\uE000-\uE07F]/g, (c) => String.fromCharCode(c.charCodeAt(0) - PRIV))
    const rules = [
      [/(`+)([\s\S]+?)\1/, (m) => [Object.assign({}, s2, { t: back(m[2]).trim(), c: 1 })]],
      [/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/, (m) => /^https?:/i.test(m[2]) ? [Object.assign({}, s2, { t: m[1] && !/^(img|image|gif)$/i.test(m[1]) ? back(m[1]) : 'Picture', u: back(m[2]) })] : /giphy/i.test(m[2]) || /^gif$/i.test(m[1]) ? [Object.assign({}, s2, { t: '[GIF]' })] : []],
      [/\[((?:[^[\]]|\[[^\]]*\])+)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+["'][^)]*["'])?\s*\)/, (m) => { let u = back(m[2]); if (/^\/?[ru]\//.test(u)) u = 'https://www.reddit.com/' + u.replace(/^\//, ''); else if (/^\//.test(u)) u = 'https://www.reddit.com' + u; else if (/^www\./i.test(u)) u = 'https://' + u; const ok = /^https?:/i.test(u); return inline(m[1], ok ? Object.assign({}, s2, { u }) : s2) }],
      [/(?:\*\*\*|___)(?=\S)([\s\S]*?\S)(?:\*\*\*|___)/, (m) => inline(m[1], Object.assign({}, s2, { b: 1, i: 1 }))],
      [/\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<![A-Za-z0-9_])__(?=\S)([\s\S]*?\S)__(?![A-Za-z0-9_])/, (m) => inline(m[1] || m[2], Object.assign({}, s2, { b: 1 }))],
      [/(?<!\*)\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)|(?<![A-Za-z0-9_/])_(?=[^\s_])([^\n]*?[^\s_])_(?![A-Za-z0-9_])/, (m) => inline(m[1] || m[2], Object.assign({}, s2, { i: 1 }))],
      [/~~(?=\S)([\s\S]*?\S)~~/, (m) => inline(m[1], Object.assign({}, s2, { s: 1 }))],
      [new RegExp(URL_RE.source), (m) => autolink(back(m[0]), s2)],
    ]
    const o = [], next = rules.map(() => -2); let p = 0 // next[k]: where rule k matches next (-1: nowhere any more)
    const hit = rules.map(() => null), R = rules.map(([re]) => new RegExp(re.source, 'g'))
    while (p < t.length) {
      let b = -1; R.forEach((re, k) => { if (next[k] !== -1 && next[k] < p) { re.lastIndex = p; hit[k] = re.exec(t); next[k] = hit[k] ? hit[k].index : -1 } if (next[k] >= 0 && (b < 0 || next[k] < next[b])) b = k })
      if (b < 0 || (st.u && /^https?:/.test(hit[b][0]))) break
      if (next[b] > p) o.push(Object.assign({}, s2, { t: back(t.slice(p, next[b])) })); o.push(...rules[b][1](hit[b])); p = next[b] + hit[b][0].length
    }
    if (p < t.length) o.push(Object.assign({}, s2, { t: back(t.slice(p)) }))
    return o
  }
  const cells = (l) => { const x = l.trim().replace(/^\|/, '').replace(/\|$/, ''); return x.replace(/\\\|/g, '\uE07C').split('|').map((c) => c.replace(/\uE07C/g, '\\|').trim()) }
  const ITEM = /^(\s*)([*+-]|\d{1,3}[.)])\s+(?=\S)/, HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/, HEAD = /^\s{0,3}(#{1,6})\s*(?=[^\s#])(.*?)\s*#*\s*$/, FENCE = /^\s*(```|~~~)\s*[\w+#.-]*\s*$/
  function md(src, q) { // -> [{ k: 'p' | 'h' | 'li' | 'code' | 'table' | 'hr', q: quote depth, r: runs, ... }]
    const L = (q ? src : clean(src)).split('\n'), o = [], Q = q || 0; let i = 0, stack = []
    while (i < L.length) {
      const l = L[i]
      if (!l.trim()) { i++; continue }
      if (FENCE.test(l)) { const c = [], f = l.match(FENCE)[1]; i++; while (i < L.length && !L[i].trim().startsWith(f)) c.push(L[i++]); i++; if (c.join('').trim()) o.push({ k: 'code', q: Q, t: c.join('\n').replace(/\s+$/, '') }); stack = []; continue }
      if (HR.test(l)) { o.push({ k: 'hr', q: Q }); i++; stack = []; continue }
      if (/^\s{0,3}>(?!!)/.test(l)) { const c = []; while (i < L.length && L[i].trim() && (/^\s{0,3}>(?!!)/.test(L[i]) || !(ITEM.test(L[i]) || HEAD.test(L[i])))) c.push(L[i++].replace(/^\s{0,3}>\s?/, '')); o.push(...md(c.join('\n'), Q + 1)); stack = []; continue }
      let m = l.match(HEAD); if (m && !/^\s*#\d/.test(l)) { o.push({ k: 'h', q: Q, lv: m[1].length, r: inline(m[2]) }); i++; stack = []; continue }
      if (l.includes('|') && i + 1 < L.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-*:?\s*)*\|?\s*$/.test(L[i + 1]) && L[i + 1].includes('|')) { const rows = [cells(l)]; i += 2; while (i < L.length && L[i].trim() && L[i].includes('|')) rows.push(cells(L[i++])); const n = rows[0].length; o.push({ k: 'table', q: Q, rows: rows.map((r) => Array.from({ length: n }, (_, c) => inline(r[c] || ''))) }); stack = []; continue }
      if ((m = l.match(ITEM))) {
        const ind = m[1].length; while (stack.length && ind < stack[stack.length - 1]) stack.pop(); if (!stack.length || ind > stack[stack.length - 1] + 1) stack.push(ind)
        const c = [l.slice(m[0].length)]; i++
        while (i < L.length && L[i].trim() && !ITEM.test(L[i]) && !HEAD.test(L[i]) && !HR.test(L[i]) && !/^\s{0,3}>(?!!)/.test(L[i])) c.push(L[i++].trim())
        const lv = Math.min(4, stack.length - 1), n = /\d/.test(m[2]) ? m[2].replace(')', '.') : ''; let b = o.length - 1; while (b >= 0 && o[b].k === 'li' && o[b].lv > lv) b--
        o.push({ k: 'li', q: Q, lv, n, nw: b >= 0 && o[b].k === 'li' && o[b].lv === lv && !o[b].n !== !n, r: inline(c.join('\n')) }) // nw: another list starts here
        let j = i; while (j < L.length && !L[j].trim()) j++; if (j < L.length && !ITEM.test(L[j])) stack = []; continue
      }
      if (/^ {4,}\S/.test(l) && (!i || !L[i - 1].trim())) { const c = []; while (i < L.length && (/^ {4,}/.test(L[i]) || (!L[i].trim() && /^ {4,}\S/.test(L[i + 1] || '')))) c.push(L[i++].replace(/^ {4}/, '')); const t = c.join('\n').replace(/\s+$/, ''); if (/[.?!]\s+[A-Z]/.test(t) && t.length > 160) o.push({ k: 'p', q: Q, r: inline(t.replace(/\n */g, '\n')) }); else o.push({ k: 'code', q: Q, t }); stack = []; continue }
      const c = [l.trim()]; i++
      while (i < L.length && L[i].trim() && !ITEM.test(L[i]) && !HEAD.test(L[i]) && !HR.test(L[i]) && !FENCE.test(L[i]) && !/^\s{0,3}>(?!!)/.test(L[i])) c.push(L[i++].trim())
      o.push({ k: 'p', q: Q, r: inline(c.join('\n')) }); stack = []
    }
    return o.filter((x) => !x.r || x.r.some((r) => r.t.trim()))
  }
  // plain paragraphs (not Reddit text): blank lines split, links work, nothing else is changed
  const plainBlocks = (t) => clean(t).split(/\n\s*\n/).filter((x) => x.trim()).map((x) => ({ k: 'p', q: 0, r: autolink(x.replace(/^\n+|\s+$/g, ''), {}) }))
  const parse = (b) => (b.k === 'raw' || b.k === 'box' ? tidy(b.t).split(/\n\s*\n/).filter((x) => x.trim()).map((x) => ({ k: 'p', q: 0, r: autolink(x.replace(/\s+$/, ''), {}) })) : b.plain || b.k === 'p' ? plainBlocks(b.t) : md(b.t))

  /* ---------- text ---------- */
  const rtxt = (r) => r.map((x) => (x.u && x.t !== x.u ? x.t + ' <' + x.u + '>' : x.t)).join('')
  function grid(rows) { // a table with straight columns; wide ones as "name: value"
    const T = rows.map((r) => r.map((c) => String(c == null ? '' : c).replace(/\s*\n\s*/g, ' '))), w = T[0].map((_, i) => Math.max(...T.map((r) => [...(r[i] || '')].length)))
    if (w.reduce((a, b) => a + b, 0) + 3 * w.length > 120) return T.slice(1).map((r) => r.map((c, i) => (c ? (T[0][i] ? T[0][i] + ': ' : '') + c : '')).filter(Boolean).join('\n')).join('\n\n')
    const line = (r) => r.map((c, i) => c + ' '.repeat(Math.max(0, w[i] - [...c].length))).join('   ').trimEnd(); return [line(T[0]), w.map((n) => '-'.repeat(n)).join('   ')].concat(T.slice(1).map(line)).join('\n')
  }
  const same = (a, b) => !!a && !!b && a.k === 'li' && b.k === 'li' && !b.nw // two lines of one list
  function mdText(P) {
    const o = []; P.forEach((x, i) => {
      const s = x.k === 'li' ? '   '.repeat(x.lv) + (x.n || '-') + ' ' + rtxt(x.r).replace(/\n/g, '\n' + '   '.repeat(x.lv + 1)) : x.k === 'table' ? grid(x.rows.map((r) => r.map(rtxt))) : x.k === 'code' ? x.t.replace(/^/gm, '    ') : x.k === 'hr' ? '- - -' : rtxt(x.r), pv = P[i - 1]
      o.push((i ? (same(pv, x) ? '\n' : '\n\n') : '') + (x.q ? s.replace(/^/gm, '> '.repeat(x.q)) : s))
    }); return o.join('')
  }
  function txt(B) {
    const o = [], add = (...a) => o.push(...a), rule = (t, c) => c.repeat(Math.max(3, Math.min(76, [...t].length)))
    B.forEach((b) => {
      const t = clean(b.t)
      if (b.k === 'h1') add(t, rule(t, '='), '')
      else if (b.k === 'h2') { const s = (b.n ? b.n + '. ' : '') + t; add('', s, rule(s, '-')) }
      else if (b.k === 'h3') add('', /^r\//.test(t) ? t : t.toUpperCase())
      else if (b.k === 'img') { if (b.u) add((t || 'Picture') + ': ' + b.u) }
      else if (b.k === 'a') add(t && t !== b.u ? t + ': ' + b.u : b.u, '')
      else if (b.k === 'toc') { b.rows.forEach((r) => add(r.n + '. ' + clean(r.t) + (r.s ? ' (' + r.s + ')' : ''))); add('') }
      else if (b.k === 'cm') add('', (b.hl ? '>> THE COMMENT WE ARE LOOKING AT\n' : '') + '* ' + b.a + (b.s ? ' (' + b.s + ')' : ''), mdText(parse(b)).replace(/^(?=.)/gm, '  '))
      else if (b.k === 'box') add('', clean(b.label).toUpperCase(), '', tidy(b.t).trim(), '')
      else if (b.k === 'table') add('', grid([b.head].concat(b.rows)), '')
      else if (b.k === 'tiles') add(b.rows.map((r) => r[0] + ': ' + r[1]).join('   '), '')
      else if (b.k === 'sep') add('', '', '='.repeat(76), '')
      else if (b.k === 'br') add('', '')
      else if (b.k === 'bars') { /* a picture only */ }
      else if (b.k === 'm') add(t)
      else add(mdText(parse(b)), '')
    })
    return o.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{4,}/g, '\n\n\n').trim().replace(/\n/g, '\r\n') + '\r\n'
  }
  const plain = (t) => mdText(md(t)) // Reddit text as clean words
  const words = (t) => clean(md(t).map((p) => (p.rows ? p.rows.flat() : [p.r || [{ t: p.t || '' }]]).map((r) => r.map((x) => x.t).join('')).join(' ')).join(' ')).replace(/\s+/g, ' ').trim() // on one line, without link addresses
  // a link as short as it can be and still work when it is typed by hand
  const shortLink = (u) => { const p = /reddit\.com\/r\/[^/]+\/comments\/(\w+)(?:\/[^/?#]*)?(?:\/(\w+))?/i.exec(u) || [], c = (/\/comment\/(\w+)/i.exec(u) || [])[1] || p[2]; return p[1] ? 'reddit.com/comments/' + p[1] + (c && c !== 'comment' ? '/_/' + c : '') : u.replace(/^https?:\/\/(www\.)?/, '') }

  /* ---------- pictures: always a plain JPEG ---------- */
  const bytesOf = (u) => { const bin = atob(u.slice(u.indexOf(',') + 1)), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a }
  function jpeg(im, max) {
    const w0 = im.naturalWidth || im.width || 0, h0 = im.naturalHeight || im.height || 0; if (!w0 || !h0) return null
    const s = Math.min(1, max / Math.max(w0, h0)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s))
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    try { g.drawImage(im, 0, 0, c.width, c.height); return { w: c.width, h: c.height, b: bytesOf(c.toDataURL('image/jpeg', 0.88)) } } catch (e) { return null } // blocked by the browser: the link is shown instead
  }

  /* ---------- fonts ---------- */
  const FN = ['regular', 'bold', 'italic'], FV = '1'; let FP = null
  function ttf(buf) {
    const v = new DataView(buf), tb = {}, n = v.getUint16(4); for (let i = 0; i < n; i++) { const o = 12 + i * 16; tb[String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))] = v.getUint32(o + 8) }
    const em = v.getUint16(tb.head + 18), nh = v.getUint16(tb.hhea + 34), ng = v.getUint16(tb.maxp + 4), wd = (g) => Math.round((v.getUint16(tb.hmtx + Math.min(g, nh - 1) * 4) * 1000) / em), map = new Map()
    const cn = v.getUint16(tb.cmap + 2); let sub = 0; for (let i = 0; i < cn; i++) { const o = tb.cmap + v.getUint32(tb.cmap + 4 + i * 8 + 4); if (v.getUint16(o) === 4) sub = o }
    const sc = v.getUint16(sub + 6) / 2; for (let s = 0; s < sc; s++) { const e = v.getUint16(sub + 14 + s * 2), a = v.getUint16(sub + 16 + sc * 2 + s * 2), d = v.getInt16(sub + 16 + sc * 4 + s * 2), ro = sub + 16 + sc * 6 + s * 2, r = v.getUint16(ro); for (let c = a; c <= e && c < 0xFFFF; c++) { let g = r ? v.getUint16(ro + r + (c - a) * 2) : (c + d) & 0xFFFF; if (r && g) g = (g + d) & 0xFFFF; if (g) map.set(c, g) } }
    const k = 1000 / em; return { buf: new Uint8Array(buf), map, wd, ng, asc: Math.round(v.getInt16(tb.hhea + 4) * k), desc: Math.round(v.getInt16(tb.hhea + 6) * k), box: [36, 38, 40, 42].map((o) => Math.round(v.getInt16(tb.head + o) * k)) }
  }
  const fonts = () => FP || (FP = Promise.all(FN.map((n) => fetch('./fonts/inter-' + n + '.ttf?v=' + FV).then((r) => { if (!r.ok) throw new Error('font ' + r.status); return r.arrayBuffer() }).then(ttf))).catch((e) => { FP = null; throw new Error('The letters for the PDF could not be loaded. Check the internet connection and try again.') }))
  async function deflate(b) { if (typeof CompressionStream === 'undefined') return null; const s = new Blob([b]).stream().pipeThrough(new CompressionStream('deflate')); return new Uint8Array(await new Response(s).arrayBuffer()) }

  /* ---------- PDF ---------- */
  const JOIN = /[\u0590-\u08FF\u0900-\u0DFF\uFB1D-\uFDFF\uFE70-\uFEFC]+/g, RTL = /^[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/ // scripts whose letters join: kept together as whole words
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null, letters = (t) => (seg ? Array.from(seg.segment(t), (x) => x.segment) : Array.from(t))
  function pieces(t) { if (/^[\u0020-\u024F\u0370-\u052F\u2010-\u2027]*$/.test(t)) return Array.from(t); const o = []; let i = 0; for (const m of t.matchAll(JOIN)) { o.push(...letters(t.slice(i, m.index)), m[0]); i = m.index + m[0].length } o.push(...letters(t.slice(i))); return o }
  const W = 595.28, H = 841.89, M = 54, TOP = 62, BOT = 56, CW = W - 2 * M
  const INK = [14, 42, 46], TX = [31, 45, 48], MU = [98, 112, 114], OR = [214, 72, 18], BL = [24, 92, 178], LN = [216, 224, 223], GR = [24, 130, 86], RD = [190, 50, 66], CO = [88, 60, 110]
  const TONE = { live: GR, gone: RD, wait: MU, ink: INK, warn: OR }
  async function pdf(B, title) {
    const F = await fonts(), used = F.map(() => new Map()); let K = 1; const pages = [], pics = [], glyphs = new Map(), marks = {}, slots = [], book = []; let pg, y
    const g = document.createElement('canvas').getContext('2d'), FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji","Segoe UI","Noto Sans",system-ui,sans-serif'
    const page = () => { pg = { o: [], links: [], pics: new Set() }; pages.push(pg); y = pages.length === 1 ? M : TOP }, low = H - BOT, fresh = () => y <= (pages.length === 1 ? M : TOP) + 0.5
    const room = (h) => { if (y + h > low && !fresh()) page() }
    // a short block stays on one page: draw it, and when it ran over the page end, take it back and draw it again on a new page
    const whole = (fn) => { const p = pg, n = pages.length, y0 = y, a = pg.o.length, c = pg.links.length; fn(); if (pages.length === n + 1 && y0 > low - 330 && y - TOP + low - y0 < 330 && y0 > TOP + 1) { pages.length = n; pg = p; pg.o.length = a; pg.links.length = c; y = y0; page(); fn() } }
    const glyph = (ch, bold, col) => { const k = (bold ? 'b' : 'n') + col + ch; let x = glyphs.get(k); if (!x) { g.font = (bold ? '700 ' : '400 ') + '100px ' + FONT; x = { ch, bold, col, i: glyphs.size, w: Math.max(1, Math.round(g.measureText(ch).width * 10)) }; glyphs.set(k, x) } return x }
    const SP = /^[\u00A0\u2000-\u200A\u202F\u3000]$/
    // one letter -> { g: glyph number, w } of a font, or { d: a drawn letter, w }
    function unit(ch, f, c, u, s) { if (SP.test(ch)) ch = ' '; if (ch.length === 1) { const id = F[f].map.get(ch.charCodeAt(0)); if (id) { used[f].set(id, ch); return { g: id, w: F[f].wd(id), f, c, u, s, sp: ch === ' ', ch } } } const d = glyph(ch, f === 1, c.join()); return { d, w: d.w, f, c, u, s, ch } }
    const runsTo = (runs, st) => { const o = []; runs.forEach((r) => { const f = r.b || st.b ? 1 : r.i || st.i ? 2 : 0, c = r.u ? BL : r.c ? CO : st.c; r.t.split('\n').forEach((part, k) => { if (k) o.push(null); pieces(part).forEach((ch) => o.push(unit(ch, f, c, r.u, r.s))) }) }); return o }
    const wide = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/
    function wrap(U, size, max0) {
      const max = (max0 * 1000) / size, lines = []; let line = [], lw = 0, word = [], ww = 0
      const push = (nl) => { while (line.length && line[line.length - 1].sp) line.pop(); line.nl = nl; lines.push(line); line = []; lw = 0 }
      const put = () => {
        if (!word.length) return
        if (lw + ww > max && line.length) { if (ww > max * 0.9 || (word[0].u && word.length > 40)) { /* a long link starts here and goes on */ } else push() }
        if (lw + ww > max) { // cut a very long word or link after / ? & = - _ or anywhere when there is no such place
          let i = 0; while (i < word.length) { let e = i, w = lw, br = -1; while (e < word.length && w + word[e].w <= max) { w += word[e].w; if (word[e].u && /[/?&=\-_.,]/.test(word[e].ch)) br = e + 1; e++ } if (e < word.length) { const far = br > i && br > e - 26 ? br : e; if (far === i && line.length) { push(); continue } const cut = Math.max(i + 1, far); line.push(...word.slice(i, cut)); i = cut; push() } else { line.push(...word.slice(i)); lw = w; i = e } }
        } else { line.push(...word); lw += ww }
        word = []; ww = 0
      }
      U.forEach((x) => { if (!x) { put(); push(1); return } if (x.sp) { put(); if (line.length && lw + x.w <= max) { line.push(x); lw += x.w } else if (!line.length && lines.length && !lines[lines.length - 1].nl) { /* no space at the start of a wrapped line */ } else if (line.length) push(); else { line.push(x); lw += x.w } return } if (wide.test(x.ch)) { put(); word = [x]; ww = x.w; put(); return } word.push(x); ww += x.w })
      put(); if (line.length || !lines.length) push(1); return lines
    }
    const n2 = (n) => (Math.round(n * 100) / 100).toString(), rgb = (c) => c.map((v) => (v / 255).toFixed(3)).join(' '), hex = (n) => n.toString(16).toUpperCase().padStart(4, '0')
    const rect = (x, yy, w, h, c) => pg.o.push(rgb(c) + ' rg ' + n2(x) + ' ' + n2(H - yy - h) + ' ' + n2(w) + ' ' + n2(h) + ' re f'), wOf = (l, z) => (l.reduce((a, u) => a + u.w, 0) * z) / 1000
    function draw(line, x, yy, z, lh) { // yy: baseline from the top
      for (let i = 0; i < line.length; i++) if (line[i].d && RTL.test(line[i].ch)) { let e = i; for (let q = i; q < line.length && ((line[q].d && RTL.test(line[q].ch)) || line[q].sp); q++) if (!line[q].sp) e = q; line = line.slice(0, i).concat(line.slice(i, e + 1).reverse(), line.slice(e + 1)); i = e }
      let o = 'BT 1 0 0 1 ' + n2(x) + ' ' + n2(H - yy) + ' Tm', f = '', c = '', run = '', X = x, lk = null, st = null
      const flush = () => { if (run) o += ' <' + run + '> Tj'; run = '' }, end = () => { if (lk) { pg.links.push([lk.x, yy - z * 0.95, X - lk.x, lh || z * 1.3, lk.u]); lk = null } }, ends = () => { if (st != null) { pg.after = (pg.after || []); pg.after.push([st, yy - z * 0.32, X - st]); st = null } }
      line.forEach((u) => {
        const nf = u.d ? 'T' + Math.floor(u.d.i / 250) : 'F' + u.f, nc = rgb(u.c); if ((lk ? lk.u : undefined) !== u.u) { end(); if (u.u) lk = { u: u.u, x: X } } if (u.s && st == null) st = X; if (!u.s) ends()
        if (nf !== f) { flush(); o += ' /' + nf + ' ' + z + ' Tf'; f = nf } if (nc !== c) { flush(); o += ' ' + nc + ' rg'; c = nc }
        run += u.d ? ((u.d.i % 250) + 1).toString(16).toUpperCase().padStart(2, '0') : hex(u.g); X += (u.w * z) / 1000
      })
      flush(); end(); ends(); pg.o.push(o + ' ET'); (pg.after || []).forEach((a) => rect(a[0], a[1], a[2], 0.7, TX)); pg.after = null; return X - x
    }
    // text in a column: x, width, size, bars on the left (quotes, comments)
    function flow(runs, o) {
      o = K === 1 ? o : Object.assign({}, o, { before: (o.before || 0) * K, after: (o.after || 0) * K }); const z = o.z * K, lh = z * (o.lh || 1.45), L = wrap(runsTo(runs, o), z, o.w), bars = o.bars || []; if (o.before && !fresh()) { bars.forEach((b) => rect(b[0], y, b[2] || 1.5, o.before, b[1])); y += o.before }
      if (L.length < 4) room(lh * L.length + (o.keep || 0)); else room(lh * 2 + (o.keep || 0))
      L.forEach((l, i) => {
        if (i === L.length - 2 && y + 2 * lh > low && y + lh <= low && L.length > 3) page(); room(lh); bars.forEach((b) => rect(b[0], y, b[2] || 1.5, lh, b[1]))
        if (i === 0 && o.mark) { const mk = wrap(runsTo([{ t: o.mark }], Object.assign({}, o, { c: o.mc || MU })), z, 60)[0]; draw(mk, o.x - 5 - wOf(mk, z), y + z * 1.02, z) }
        if (l.length) draw(l, o.x + (o.right ? o.w - wOf(l, z) : 0), y + z * 1.02, z, lh); y += lh
      }); if (o.after) { if (y + o.after <= low) (o.ab || bars).forEach((b) => rect(b[0], y, b[2] || 1.5, o.after, b[1])); y += o.after } return L.length
    }
    const rt = (t) => [{ t: clean(t) }]
    function table(rows, o) { // rows of runs; the first is the head
      const n = rows[0].length, z = o.z || 9, pad = 5, U = rows.map((r, i) => r.map((c) => runsTo(c, { c: i ? TX : INK, b: !i })))
      const nat = Array.from({ length: n }, (_, c) => Math.max(18, ...U.map((r) => Math.max(...r[c].reduce((a, u) => { if (!u) a.push(0); else a[a.length - 1] += u.w; return a }, [0])) * z / 1000)) + 1), mn = Array.from({ length: n }, (_, c) => Math.min(150, Math.max(18, ...U.map((r) => { let b = 0, w = 0; r[c].forEach((u) => { if (!u || u.sp) w = 0; else { w += u.w; b = Math.max(b, w) } }); return (b * z) / 1000 })) + 1))
      const av = o.w - n * pad * 2; let w = nat.slice(); if (o.cols) w = o.cols.map((k) => k * o.w - pad * 2); else if (nat.reduce((a, b) => a + b, 0) > av) { const need = mn.map((m, i) => Math.min(m, nat[i])), sm = need.reduce((a, b) => a + b, 0); if (sm > av) w = need.map((m) => (m * av) / sm); else { const ex = nat.map((v, i) => v - need[i]), se = ex.reduce((a, b) => a + b, 0) || 1; w = need.map((m, i) => m + (ex[i] / se) * (av - sm)) } }
      const lh = z * 1.35, tw = w.reduce((a, b) => a + b, 0) + n * pad * 2, C = U.map((r) => r.map((c, i) => wrap(c, z, w[i]))), hOf = (r) => Math.max(...r.map((c) => c.length)) * lh + 7
      const row = (r, head) => { let x = o.x; const h = hOf(r); r.forEach((c, i) => { c.forEach((l, k) => { if (l.length) draw(l, x + pad, y + 3.5 + k * lh + z * 1.0, z, lh) }); x += w[i] + pad * 2 }); y += h; rect(o.x, y - 0.5, tw, head ? 1 : 0.5, head ? INK : LN) }
      room(hOf(C[0]) + hOf(C[1] || C[0])); row(C[0], 1); C.slice(1).forEach((r) => { const h = hOf(r); if (y + h > low && !fresh() && h < low - TOP - 60) { page(); row(C[0], 1) } else if (y + h > low && h >= low - TOP - 60) { // one row taller than a page: written as text
        r.forEach((c) => c.forEach((l) => { room(lh); draw(l, o.x + pad, y + z, z, lh); y += lh })); return } row(r) }); y += 8
    }
    function body(P, o) { // Reddit text
      o = Object.assign({ x: M, w: CW, z: 10.5, bars: [], c: TX }, o)
      P.forEach((x, i) => {
        const nx = P[i + 1], q = x.q || 0, bars = o.bars.concat(Array.from({ length: q }, (_, k) => [o.x + k * 11, LN, 2])), X = o.x + q * 11, w = o.w - q * 11, gap = !nx ? 0 : same(x, nx) ? 2 : 6, base = { z: o.z, c: q ? MU : o.c, bars, after: gap }
        if (nx && (nx.q || 0) < q) base.ab = o.bars // the bar ends with the quote
        if (x.k === 'h') flow(x.r, Object.assign(base, { x: X, w, z: o.z + (x.lv < 3 ? 1.5 : 0.5), b: 1, c: INK, before: i ? 4 : 0, after: 3, keep: 30 }))
        else if (x.k === 'li') { const ind = 15 + x.lv * 15 + (x.n.length > 2 ? 5 : 0); flow(x.r, Object.assign(base, { x: X + ind, w: w - ind, mark: x.n || (x.lv % 2 ? '–' : '•') })) }
        else if (x.k === 'code') flow([{ t: x.t, c: 1 }], Object.assign(base, { x: X + 9, w: w - 9, z: o.z - 1, bars: bars.concat([[X, LN, 1]]) }))
        else if (x.k === 'table') { table(x.rows, { x: X, w, z: 9 }) }
        else if (x.k === 'hr') { room(14); rect(X, y + 4, 60, 0.7, LN); y += 14 }
        else flow(x.r, Object.assign(base, { x: X, w }))
      })
    }
    function text(b) {
      if (b.k === 'h1') { rect(M, y, 34, 4, OR); y += 16; flow(rt(b.t), { x: M, w: CW, z: 24, b: 1, c: INK, lh: 1.2, after: 6 }); return }
      if (b.k === 'h2') { const nw = b.n ? 22 + String(b.n).length * 5 : 0; room(70); if (b.id) { marks[b.id] = [pages.length - 1, y]; book.push([(b.n ? b.n + '. ' : '') + clean(b.t), pages.length - 1, y]) } if (b.n) draw(wrap(runsTo([{ t: String(b.n) }], { b: 1, c: OR }), 15, 60)[0], M, y + 15.3, 15); flow(rt(b.t), { x: M + nw, w: CW - nw, z: 15, b: 1, c: INK, lh: 1.27, after: 4, keep: 40 }); return }
      if (b.k === 'h3') { flow(rt(b.t), { x: M, w: CW, z: 11, b: 1, c: INK, before: 9, after: 4, keep: 34 }); return }
      if (b.k === 'm') { flow(autolink(clean(b.t), {}), { x: M, w: CW, z: 9, c: MU, after: 4 }); return }
      if (b.k === 'a') { flow([{ t: clean(b.t || b.u), u: b.u }], { x: M, w: CW, z: 9, c: BL, after: 10 }); return }
      body(parse(b)); y += 7
    }
    page()
    const place = (b) => {
      if (b.k === 'br') { if (!fresh()) page(); return }
      if (b.k === 'sep') { if (fresh()) return; if (b.pg || y > low - 210) return page(); y += 14; rect(M, y, CW, 0.8, LN); y += 20; return }
      if (b.k === 'img') {
        const j = b.im && jpeg(b.im, 1500); if (!j) { if (b.u) text({ k: 'a', t: 'Open ' + (b.t || 'the picture').replace(/^P/, 'p'), u: b.u }); return }
        let k = Math.min(CW / j.w, 310 / j.h, 0.75); { const av = low - y - 24; if (j.h * k > av && av >= 150) k = av / j.h } const w = j.w * k, h = j.h * k; room(h + 22); const i = pics.push(j) - 1; pg.pics.add(i)
        pg.o.push('q ' + n2(w) + ' 0 0 ' + n2(h) + ' ' + n2(M) + ' ' + n2(H - y - h) + ' cm /P' + i + ' Do Q'); if (b.u) pg.links.push([M, y, w, h, b.u]); y += h + 6; if (b.t) text({ k: 'm', t: b.t }); else y += 6; return
      }
      if (b.k === 'toc') { b.rows.forEach((r) => { const z = 10, t = [{ t: clean(r.t) }].concat(r.s ? [{ t: '  ' + r.s, mu: 1 }] : []), U = runsTo([t[0]], { c: TX }).concat(t[1] ? runsTo([t[1]], { c: MU }) : []), L = wrap(U, z, CW - 62), lh = z * 1.4, y0 = y; room(lh * L.length + 5); const top = y; draw(wrap(runsTo([{ t: r.n + '.' }], { b: 1, c: OR }), z, 40)[0], M, y + z * 1.02, z); L.forEach((l) => { draw(l, M + 24, y + z * 1.02, z); y += lh }); if (r.id) { slots.push([pages.length - 1, top + z * 1.02, z, r.id]); pg.links.push([M, top, CW, y - top, null, r.id]) } y += 4; rect(M, y - 2, CW, 0.4, LN); y += 2 }); y += 8; return }
      if (b.k === 'cm') return whole(() => {
        const X = M + 14, bar = [[M + 2, b.hl ? OR : LN, b.hl ? 3 : 2]]; if (b.hl) flow(rt('The comment we are looking at'), { x: X, w: CW - 14, z: 8.5, b: 1, c: OR, bars: bar, keep: 40, after: 1 })
        flow([{ t: clean(b.a), b: 1 }].concat(b.s ? [{ t: '   ' + b.s }] : []), { x: X, w: CW - 14, z: 9, c: MU, bars: bar, keep: 46, after: 2 }); body(parse(b), { x: X, w: CW - 14, z: 10, bars: bar }); y += 11
      })
      if (b.k === 'box') { const bar = [[M, OR, 3]], X = M + 14; y += 6; flow(rt(b.label), { x: X, w: CW - 14, z: 9.5, b: 1, c: OR, bars: bar, keep: 34, after: 4 }); body(parse(b), { x: X, w: CW - 14, bars: bar }); y += 12; return }
      if (b.k === 'table') { const rows = [b.head.map((c) => [{ t: String(c) }])].concat(b.rows.map((r) => r.map((c, i) => { const t = clean(c == null ? '' : c), u = b.link === i && /^https?:/i.test(t); return u ? [{ t: shortLink(t), u: t }] : [{ t, b: b.bold === i }] }))); table(rows, { x: M, w: CW, z: b.z || 8.5, cols: b.w }); return }
      if (b.k === 'tiles') { const n = b.rows.length, gp = 8, w = (CW - gp * (n - 1)) / n; room(60); b.rows.forEach((r, i) => { const x = M + i * (w + gp), c = TONE[r[2]] || INK; rect(x, y, w, 0.7, LN); rect(x, y + 50, w, 0.7, LN); rect(x, y, 0.7, 50.7, LN); rect(x + w - 0.7, y, 0.7, 50.7, LN); rect(x, y, w, 2.5, c); draw(wrap(runsTo([{ t: String(r[1]) }], { b: 1, c }), 19, w)[0], x + 9, y + 27, 19); draw(wrap(runsTo([{ t: r[0] }], { c: MU }), 8, w - 12)[0], x + 9, y + 41, 8) }); y += 64; return }
      if (b.k === 'bars') { const ch = 90; room(ch + 40); flow(rt(b.t), { x: M, w: CW, z: 9, c: MU, after: 6 }); const mx = Math.max(1, ...b.rows.map((r) => r.reduce((a, q) => a + q[0], 0))), bw = CW / b.rows.length, bb = Math.min(bw * 0.72, 34); b.rows.forEach((r, i) => { let yy = y + ch; r.forEach(([n, t]) => { if (!n) return; const h = (n / mx) * (ch - 4); yy -= h; rect(M + i * bw + (bw - bb) / 2, yy, bb, h, TONE[t] || INK) }) }); y += ch; rect(M, y, CW, 0.7, LN); y += 4; const e = wrap(runsTo([{ t: b.to }], { c: MU }), 8, 200)[0]; draw(wrap(runsTo([{ t: b.from }], { c: MU }), 8, 200)[0], M, y + 8, 8); draw(e, W - M - wOf(e, 8), y + 8, 8); y += 24; return }
      text(b)
    }
    for (let i = 0; i < B.length; i++) {
      if (!(B[i].k === 'sep' && B[i].pg)) { place(B[i]); continue }
      let e = i + 1; while (e < B.length && B[e].k !== 'sep' && B[e].k !== 'br') e++
      place(B[i]); const G = B.slice(i + 1, e), n = pages.length, bk = book.length, pc = pics.length, run = (k) => { pages.length = n - 1; page(); book.length = bk; pics.length = pc; K = k; G.forEach(place); K = 1; return pages.length - n }
      const over = run(1), left = y; if (over && left < TOP + 190 && ![0.96, 0.92, 0.88].some((k) => run(k) < over)) run(1); i = e - 1
    }
    slots.forEach(([p, yy, z, id]) => { const m = marks[id]; if (!m) return; pg = pages[p]; const l = wrap(runsTo([{ t: String(m[0] + 1) }], { c: MU }), z, 60)[0]; draw(l, W - M - wOf(l, z), yy, z) })
    const short = (t, z, w) => { let l = wrap(runsTo([{ t }], { c: MU }), z, 1e5)[0]; if (wOf(l, z) <= w) return l; while (l.length && wOf(l, z) > w - 8) l.pop(); return l.concat(runsTo([{ t: '…' }], { c: MU })) }
    pages.forEach((p, i) => { pg = p; const l = wrap(runsTo([{ t: 'Page ' + (i + 1) + ' of ' + pages.length }], { c: MU }), 8, 200)[0]; draw(l, W - M - wOf(l, 8), H - 28, 8); if (i) { draw(short(clean(title || ''), 8, CW - 20), M, 40, 8); rect(M, 47, CW, 0.5, LN) } })

    // the drawn letters, one small picture each
    const GL = [...glyphs.values()]
    GL.forEach((x) => { const c = document.createElement('canvas'), k = 0.8; c.width = Math.max(1, Math.ceil((x.w / 10) * k)); c.height = Math.ceil(125 * k); const q = c.getContext('2d'); q.fillStyle = '#fff'; q.fillRect(0, 0, c.width, c.height); q.scale(k, k); q.fillStyle = 'rgb(' + x.col + ')'; q.font = (x.bold ? '700 ' : '400 ') + '100px ' + FONT; q.textBaseline = 'alphabetic'; q.fillText(x.ch, 0, 98); x.pic = { w: c.width, h: c.height, b: bytesOf(c.toDataURL('image/jpeg', 0.92)) } })
    // write the file
    const parts = [], at = []; let len = 0, next = 1
    const raw = (d) => { if (typeof d !== 'string') return d; const b = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) b[i] = d.charCodeAt(i) & 255; return b }, put = (d) => { const b = raw(d); parts.push(b); len += b.length }
    const id = () => next++, obj = (n, d) => { at[n] = len; put(n + ' 0 obj\n'); [].concat(d).forEach(put); put('\nendobj\n') }
    const stream = async (n, dict, d, keep) => { let b = raw(d), z = keep ? null : await deflate(b); if (z && z.length >= b.length) z = null; obj(n, ['<< ' + dict + (z ? ' /Filter /FlateDecode' : '') + ' /Length ' + (z || b).length + ' >>\nstream\n', z || b, '\nendstream']) }
    const image = async (j) => { const n = id(); await stream(n, '/Type /XObject /Subtype /Image /Width ' + j.w + ' /Height ' + j.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', j.b, 1); return n }
    const u16 = (t) => { let o = ''; for (let i = 0; i < t.length; i++) o += t.charCodeAt(i).toString(16).padStart(4, '0'); return o.toUpperCase() }
    const cmap = (wdt, ents) => { let map = ''; for (let i = 0; i < ents.length; i += 100) { const C = ents.slice(i, i + 100); map += C.length + ' beginbfchar\n' + C.map(([c, t]) => '<' + c.toString(16).toUpperCase().padStart(wdt, '0') + '> <' + u16(t) + '>').join('\n') + '\nendbfchar\n' } return '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <' + '0'.repeat(wdt) + '> <' + 'F'.repeat(wdt) + '> endcodespacerange\n' + map + 'endcmap CMapName currentdict /CMap defineresource pop end end' }
    put('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n')
    const cat = id(), tree = id(), info = id(), out = id(), fl = []
    obj(info, '<< /Title <FEFF' + u16(clean(title || 'Reddit Monitor')) + '> /Producer (Reddit Monitor) >>')
    for (let f = 0; f < 3; f++) {
      if (!used[f].size) continue; const X = F[f], ff = id(), ds = id(), cid = id(), um = id(), n = id(), nm = 'RMDOC' + 'ABC'[f] + '+Inter-' + FN[f], G = [...used[f].entries()].sort((a, b) => a[0] - b[0])
      await stream(ff, '/Length1 ' + X.buf.length, X.buf); await stream(um, '', cmap(4, G))
      obj(ds, '<< /Type /FontDescriptor /FontName /' + nm + ' /Flags ' + (f === 2 ? 96 : 32) + ' /FontBBox [' + X.box.join(' ') + '] /ItalicAngle ' + (f === 2 ? -9 : 0) + ' /Ascent ' + X.asc + ' /Descent ' + X.desc + ' /CapHeight 727 /StemV ' + (f === 1 ? 140 : 85) + ' /FontFile2 ' + ff + ' 0 R >>')
      obj(cid, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /' + nm + ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ' + ds + ' 0 R /DW 600 /W [' + G.map(([k]) => k + ' [' + X.wd(k) + ']').join(' ') + '] /CIDToGIDMap /Identity >>')
      obj(n, '<< /Type /Font /Subtype /Type0 /BaseFont /' + nm + ' /Encoding /Identity-H /DescendantFonts [' + cid + ' 0 R] /ToUnicode ' + um + ' 0 R >>'); fl.push('/F' + f + ' ' + n + ' 0 R')
    }
    for (let k = 0; k * 250 < GL.length; k++) {
      const S = GL.slice(k * 250, k * 250 + 250), im = [], pr = [], um = id(), em = id(), n = id(); for (const x of S) im.push(await image(x.pic)); for (let i = 0; i < S.length; i++) { const q = id(); pr.push(q); await stream(q, '', S[i].w + ' 0 d0 q ' + S[i].w + ' 0 0 1250 0 -270 cm /G' + i + ' Do Q', 1) } await stream(em, '', '600 0 d0', 1)
      await stream(um, '', cmap(2, S.map((x, i) => [i + 1, RTL.test(x.ch) ? Array.from(x.ch).reverse().join('') : x.ch])))
      obj(n, '<< /Type /Font /Subtype /Type3 /FontBBox [0 -270 1300 980] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar 1 /LastChar ' + (S.length + 1) + ' /Widths [' + S.map((x) => x.w).join(' ') + ' 600] /Encoding << /Type /Encoding /Differences [1 ' + S.map((x, i) => '/g' + i).join(' ') + ' /m] >> /CharProcs << ' + pr.map((p, i) => '/g' + i + ' ' + p + ' 0 R').join(' ') + ' /m ' + em + ' 0 R >> /Resources << /XObject << ' + im.map((p, i) => '/G' + i + ' ' + p + ' 0 R').join(' ') + ' >> >> /ToUnicode ' + um + ' 0 R >>'); fl.push('/T' + k + ' ' + n + ' 0 R')
    }
    const pn = []; for (const p of pics) pn.push(await image(p))
    const kids = pages.map(() => id()), dest = (p, yy) => '[' + kids[p] + ' 0 R /XYZ 0 ' + n2(H - yy + 12) + ' 0]'
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i], cs = id(); await stream(cs, '', p.o.join('\n'))
      const an = p.links.filter((l) => l[5] ? marks[l[5]] : /^https?:\/\//i.test(l[4] || '')).map((l) => { const n = id(); obj(n, '<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [' + [l[0], H - l[1] - l[3], l[0] + l[2], H - l[1]].map(n2).join(' ') + '] ' + (l[5] ? '/Dest ' + dest(...marks[l[5]]) : '/A << /S /URI /URI (' + Array.from(enc.encode(l[4]), (c) => (c > 126 || c < 33 || c === 40 || c === 41 || c === 92 ? '%' + c.toString(16).toUpperCase().padStart(2, '0') : String.fromCharCode(c))).join('') + ') >>') + ' >>'); return n })
      obj(kids[i], '<< /Type /Page /Parent ' + tree + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + cs + ' 0 R /Resources << /Font << ' + fl.join(' ') + ' >> /XObject << ' + [...p.pics].map((q) => '/P' + q + ' ' + pn[q] + ' 0 R').join(' ') + ' >> >>' + (an.length ? ' /Annots [' + an.map((x) => x + ' 0 R').join(' ') + ']' : '') + ' >>')
    }
    const bk = book.map(() => id()); book.forEach(([t, p, yy], i) => obj(bk[i], '<< /Title <FEFF' + u16(t.slice(0, 160)) + '> /Parent ' + out + ' 0 R /Dest ' + dest(p, yy) + (i ? ' /Prev ' + bk[i - 1] + ' 0 R' : '') + (i < bk.length - 1 ? ' /Next ' + bk[i + 1] + ' 0 R' : '') + ' >>'))
    obj(out, '<< /Type /Outlines /Count ' + bk.length + (bk.length ? ' /First ' + bk[0] + ' 0 R /Last ' + bk[bk.length - 1] + ' 0 R' : '') + ' >>')
    obj(cat, '<< /Type /Catalog /Pages ' + tree + ' 0 R /Lang (en)' + (bk.length ? ' /Outlines ' + out + ' 0 R' : '') + ' >>'); obj(tree, '<< /Type /Pages /Count ' + kids.length + ' /Kids [' + kids.map((x) => x + ' 0 R').join(' ') + '] >>')
    const xr = len; put('xref\n0 ' + next + '\n0000000000 65535 f \n'); for (let n = 1; n < next; n++) put(String(at[n]).padStart(10, '0') + ' 00000 n \n')
    put('trailer\n<< /Size ' + next + ' /Root ' + cat + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xr + '\n%%EOF')
    const r = new Blob(parts, { type: 'application/pdf' }); r.rmPages = pages.length; return r
  }

  /* ---------- Word (.docx) ---------- */
  let CRC = null
  function crc(b) { if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0 } } let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }
  function zip(files, type) {
    const out = [], dir = []; let at = 0
    files.forEach(([name, d]) => {
      const n = enc.encode(name), b = typeof d === 'string' ? enc.encode(d) : d, v = new DataView(new ArrayBuffer(30)), c = crc(b)
      const head = (o, q) => { o.setUint16(q, 20, true); o.setUint16(q + 2, 0x0800, true); o.setUint16(q + 4, 0, true); o.setUint16(q + 6, 0, true); o.setUint16(q + 8, 33, true); o.setUint32(q + 10, c, true); o.setUint32(q + 14, b.length, true); o.setUint32(q + 18, b.length, true); o.setUint16(q + 22, n.length, true) }
      v.setUint32(0, 0x04034B50, true); head(v, 4); out.push(new Uint8Array(v.buffer), n, b)
      const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014B50, true); e.setUint16(4, 20, true); head(e, 6); e.setUint32(42, at, true); dir.push(new Uint8Array(e.buffer), n); at += 30 + n.length + b.length
    })
    const dl = dir.reduce((a, x) => a + x.length, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054B50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, dl, true); z.setUint32(16, at, true)
    return new Blob([...out, ...dir, new Uint8Array(z.buffer)], { type })
  }
  function docx(B, title) {
    const x = (t) => clean(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), xr = (t) => tidy(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), rel = [], media = []; let ni = 0, bmk = 0
    const D = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', addRel = (type, target, ext) => { rel.push('<Relationship Id="r' + (rel.length + 10) + '" Type="' + D + '/' + type + '" Target="' + target + '"' + (ext ? ' TargetMode="External"' : '') + '/>'); return 'r' + (rel.length + 9) }
    const rpr = (r) => { const p = (r.c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') + (r.b ? '<w:b/>' : '') + (r.i ? '<w:i/>' : '') + (r.s ? '<w:strike/>' : '') + (r.u ? '<w:color w:val="185CB2"/>' : r.col ? '<w:color w:val="' + r.col + '"/>' : '') + (r.z ? '<w:sz w:val="' + r.z + '"/>' : '') + (r.u ? '<w:u w:val="single"/>' : ''); return p ? '<w:rPr>' + p + '</w:rPr>' : '' }
    const run = (r) => r.t.split('\n').map((l, i) => '<w:r>' + rpr(r) + (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + xr(l) + '</w:t></w:r>').join('')
    const runs = (R) => R.map((r) => { if (!r.u || !/^https?:\/\//i.test(r.u)) return run(Object.assign({}, r, { u: '' })); let u = r.u; try { u = new URL(r.u).href } catch (e) { return run(Object.assign({}, r, { u: '' })) } return '<w:hyperlink r:id="' + addRel('hyperlink', xr(u), 1) + '">' + run(r) + '</w:hyperlink>' }).join('')
    const para = (s, inner, ppr) => '<w:p><w:pPr>' + (s ? '<w:pStyle w:val="' + s + '"/>' : '') + (ppr || '') + '</w:pPr>' + inner + '</w:p>'
    const table = (rows, wd) => { const n = rows[0].length, tw = 9638, w = (wd || Array.from({ length: n }, () => 1 / n)).map((k) => Math.round(k * tw)), bd = (c, z) => '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="single" w:sz="' + z + '" w:space="0" w:color="' + c + '"/><w:right w:val="nil"/>'
      return '<w:tbl><w:tblPr><w:tblW w:w="' + tw + '" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + w.map((v) => '<w:gridCol w:w="' + v + '"/>').join('') + '</w:tblGrid>' + rows.map((r, i) => '<w:tr><w:trPr><w:cantSplit/>' + (i ? '' : '<w:tblHeader/>') + '</w:trPr>' + r.map((c, k) => '<w:tc><w:tcPr><w:tcW w:w="' + w[k] + '" w:type="dxa"/><w:tcBorders>' + bd(i ? 'D8E0DF' : '0E2A2E', i ? 4 : 8) + '</w:tcBorders></w:tcPr>' + para('Cell', runs(i ? c : c.map((q) => Object.assign({}, q, { b: 1 })))) + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>' + para('Cell', '') }
    const share = (rows) => { const n = rows[0].length, m = Array.from({ length: n }, (_, c) => Math.min(60, Math.max(6, ...rows.map((r) => r[c].reduce((a, q) => a + q.t.length, 0))))), s = m.reduce((a, b) => a + b, 0); return m.map((v) => v / s) }
    const bar = (c, sp) => '<w:pBdr><w:left w:val="single" w:sz="18" w:space="' + (sp || 10) + '" w:color="' + c + '"/></w:pBdr>'
    const body = (P, o) => { o = o || {}; return P.map((p, i) => {
      const ql = p.q || 0, base = (o.ind || 0) + ql * 280, br = ql ? bar('C9D3D1') : o.bar ? bar(o.bar) : '', nx = P[i + 1], sp = !nx && o.last ? '<w:spacing w:after="' + o.last + '"/>' : same(p, nx) ? '<w:spacing w:after="30"/>' : '', ind = (l, h) => '<w:ind w:left="' + l + '"' + (h ? ' w:hanging="' + h + '"' : '') + '/>', C = ql ? p.r && p.r.map((r) => Object.assign({ col: '62706F' }, r)) : p.r
      if (p.k === 'table') return table(p.rows, share(p.rows)); if (p.k === 'hr') return para('', '', '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="D8E0DF"/></w:pBdr>' + ind(base))
      if (p.k === 'h') return para(p.lv < 3 ? 'Heading3' : 'Heading4', runs(C), br + ind(base)); if (p.k === 'code') return para('Code', run({ t: p.t }), ind(base + 200))
      if (p.k === 'li') { const l = base + 360 + p.lv * 360; return para('', p.n ? run({ t: p.n }) + '<w:r><w:tab/></w:r>' + runs(C) : '<w:r><w:t>' + (p.lv % 2 ? '–' : '•') + '</w:t></w:r><w:r><w:tab/></w:r>' + runs(C), br + '<w:tabs><w:tab w:val="left" w:pos="' + l + '"/></w:tabs>' + sp + ind(l, 360)) }
      return para('', runs(C), br + sp + ind(base)) }).join('') }
    let nextPg = ''
    const one = (b) => {
      if (b.k === 'br' || (b.k === 'sep' && b.pg)) { nextPg = '<w:pageBreakBefore/>'; return '' }
      const pb = nextPg; nextPg = ''; if (pb && b.k !== 'h2') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + one(b)
      if (b.k === 'sep') return para('', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D8E0DF"/></w:pBdr><w:spacing w:before="120" w:after="200"/>')
      if (b.k === 'img') {
        const j = b.im && jpeg(b.im, 1500); if (!j) return b.u ? para('Small', runs([{ t: 'Open ' + (b.t || 'the picture').replace(/^P/, 'p'), u: b.u }])) : ''
        ni++; media.push(['word/media/p' + ni + '.jpeg', j.b]); const rid = addRel('image', 'media/p' + ni + '.jpeg'), k = Math.min(9525, 6100000 / j.w, 4200000 / j.h), cx = Math.round(j.w * k), cy = Math.round(j.h * k), alt = x(b.t || 'Picture')
        return para('', '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + ni + '" name="Picture ' + ni + '" descr="' + alt + '"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="' + ni + '" name="p' + ni + '.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>') + (b.t ? para('Small', run({ t: clean(b.t) })) : '')
      }
      if (b.k === 'a') return para('Small', runs([{ t: clean(b.t || b.u), u: b.u }]), '<w:keepNext/><w:spacing w:after="140"/>')
      if (b.k === 'toc') return b.rows.map((r) => para('Toc', run({ t: String(r.n) + '.', b: 1, col: 'D64812' }) + '<w:r><w:tab/></w:r><w:hyperlink w:anchor="' + r.id + '">' + run({ t: clean(r.t) }) + '</w:hyperlink>' + (r.s ? run({ t: '   ' + r.s, col: '62706F', z: 18 }) : ''))).join('')
      if (b.k === 'cm') return para('Small', (b.hl ? run({ t: 'The comment we are looking at   ', b: 1, col: 'D64812' }) : '') + run({ t: clean(b.a), b: 1 }) + (b.s ? run({ t: '   ' + b.s }) : ''), '<w:keepNext/>' + bar(b.hl ? 'D64812' : 'D8E0DF') + '<w:spacing w:before="160" w:after="40"/><w:ind w:left="240"/>') + body(parse(b), { ind: 240, bar: b.hl ? 'D64812' : 'D8E0DF', last: 160 })
      if (b.k === 'box') return para('', run({ t: clean(b.label), b: 1, col: 'D64812' }), '<w:keepNext/>' + bar('D64812') + '<w:spacing w:before="200" w:after="60"/><w:ind w:left="240"/>') + body(parse(b), { ind: 240, bar: 'D64812', last: 200 })
      if (b.k === 'table') { const rows = [b.head.map((c) => [{ t: String(c) }])].concat(b.rows.map((r) => r.map((c, i) => { const t = clean(c == null ? '' : c); return b.link === i && /^https?:/i.test(t) ? [{ t: shortLink(t), u: t }] : [{ t }] }))); return table(rows, b.w || share(rows)) }
      if (b.k === 'tiles') return table([b.rows.map((r) => [{ t: r[0] }]), b.rows.map((r) => [{ t: String(r[1]), b: 1, z: 32 }])])
      if (b.k === 'bars') return ''
      if (b.k === 'h2' && b.id) { bmk++; return para('Heading2', '<w:bookmarkStart w:id="' + bmk + '" w:name="' + b.id + '"/>' + (b.n ? run({ t: b.n + '.  ', col: 'D64812' }) : '') + run({ t: clean(b.t) }) + '<w:bookmarkEnd w:id="' + bmk + '"/>', pb) }
      const s = { h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', m: 'Small' }[b.k]; if (s) return para(s, runs(b.k === 'm' ? autolink(clean(b.t), {}) : [{ t: (b.n ? b.n + '.  ' : '') + clean(b.t) }]), pb || (b.kn ? '<w:keepNext/>' : ''))
      return body(parse(b))
    }
    const bd = B.map(one).join('')
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/package/2006/relationships', CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
    const sty = (i, n, z, c, bold, bf, af, lvl, more) => '<w:style w:type="paragraph" w:styleId="' + i + '"><w:name w:val="' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>' + (bold ? '<w:keepNext/><w:keepLines/>' : '') + (more || '') + '<w:spacing w:before="' + bf + '" w:after="' + af + '"/>' + (lvl == null ? '' : '<w:outlineLvl w:val="' + lvl + '"/>') + '</w:pPr><w:rPr>' + (i === 'Code' ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') + (bold ? '<w:b/>' : '') + '<w:color w:val="' + c + '"/><w:sz w:val="' + z + '"/></w:rPr></w:style>'
    const fld = (c) => '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ' + c + ' </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
    return zip([
      ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="' + CT + 'document.main+xml"/><Override PartName="/word/styles.xml" ContentType="' + CT + 'styles+xml"/><Override PartName="/word/footer1.xml" ContentType="' + CT + 'footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
      ['_rels/.rels', X + '<Relationships xmlns="' + R + '"><Relationship Id="r1" Type="' + D + '/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
      ['docProps/core.xml', X + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + x(title || '') + '</dc:title></cp:coreProperties>'],
      ['word/document.xml', X + '<w:document ' + NS + ' xmlns:r="' + D + '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>' + bd + '<w:sectPr><w:footerReference w:type="default" r:id="r2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="560" w:gutter="0"/></w:sectPr></w:body></w:document>'],
      ['word/footer1.xml', X + '<w:ftr ' + NS + '>' + para('Small', '<w:r><w:t xml:space="preserve">Page </w:t></w:r>' + fld('PAGE') + '<w:r><w:t xml:space="preserve"> of </w:t></w:r>' + fld('NUMPAGES'), '<w:jc w:val="right"/>') + '</w:ftr>'],
      ['word/styles.xml', X + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:color w:val="1F2D30"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="269" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + sty('Heading1', 'heading 1', 48, '0E2A2E', 1, 0, 80, 0) + sty('Heading2', 'heading 2', 30, '0E2A2E', 1, 200, 60, 1) + sty('Heading3', 'heading 3', 24, '0E2A2E', 1, 180, 60, 2) + sty('Heading4', 'heading 4', 22, '0E2A2E', 1, 120, 40, 3) + sty('Small', 'Small text', 18, '62706F', 0, 0, 60) + sty('Cell', 'Table text', 18, '1F2D30', 0, 0, 0) + sty('Code', 'Code', 19, '583C6E', 0, 0, 120) + sty('Toc', 'Contents line', 21, '1F2D30', 0, 0, 70, null, '<w:tabs><w:tab w:val="left" w:pos="480"/></w:tabs>').replace('w:after="70"/>', 'w:after="70"/><w:ind w:left="480" w:hanging="480"/>') + '</w:styles>'],
      ['word/_rels/document.xml.rels', X + '<Relationships xmlns="' + R + '"><Relationship Id="r1" Type="' + D + '/styles" Target="styles.xml"/><Relationship Id="r2" Type="' + D + '/footer" Target="footer1.xml"/>' + rel.join('') + '</Relationships>'],
    ].concat(media), CT + 'document')
  }

  const txtBlob = (t) => new Blob(['\uFEFF' + String(t).replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }) // opens right in every program
  function save(name, blob) { const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000) }
  function word(B, title) { const d = docx(B, title); d.rmText = txt(B); return d } // (the Downloads box shows a Word file by its text)
  // all three files of one document, ready to download
  async function files(name, B, title) { const t = txt(B), p = await pdf(B, title); return { name, text: t, pages: p.rmPages, pdf: p, docx: word(B, title), txt: txtBlob(t) } }
  window.RMF = { txt, pdf, docx: word, files, save, txtBlob, plain, words, md, clean, warm: () => fonts().catch(() => {}) }
})()
