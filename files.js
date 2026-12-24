/* One place for "work in progress" and for making files.
   RMJ: a job (reading posts, making files) shows a moving bar while it runs, turns green when it has really finished,
        and then shows the download buttons. It is drawn next to the buttons that started it (RMJ.slot) and, when that
        place is not on the screen, in a small card at the bottom.
   RMF: turns a simple list of blocks (headings, text, links, pictures) into a PDF, a Word file and a text file.
        The PDF holds real, visible text: it can be selected, searched, copied and read by any program without OCR.
        Letters the standard PDF font does not have (emoji, Chinese, Arabic...) are added as small drawn letters that
        still copy as the right characters.
   Block kinds: h1, h2, h3, p (text), m (small grey text), a (link: t, u), img (im, u, t), br (new page). */
(function () {
  'use strict'
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const enc = new TextEncoder()
  const tidy = (t) => String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200E\u200F\u2028\u2029\uFEFF\uFFFE\uFFFF]/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1')

  /* ---------- text ---------- */
  function txt(B) {
    const o = []
    B.forEach((b) => {
      const t = tidy(b.t)
      if (b.k === 'br') o.push('', '')
      else if (b.k === 'h1') o.push(t, '='.repeat(Math.min(70, t.length)), '')
      else if (b.k === 'h2') o.push('', '==== ' + t + ' ====', '')
      else if (b.k === 'h3') o.push('', /^r\//.test(t) ? t : t.toUpperCase())
      else if (b.k === 'img') o.push((t || 'Picture') + ': ' + (b.u || ''))
      else if (b.k === 'a') o.push(t && t !== b.u ? t + ' ' + b.u : b.u)
      else o.push(t)
    })
    return o.join('\n').replace(/\n{4,}/g, '\n\n\n').replace(/\n/g, '\r\n')
  }

  /* ---------- pictures: always a plain JPEG ---------- */
  function jpeg(im, max) {
    const w0 = im.naturalWidth || im.width || 0, h0 = im.naturalHeight || im.height || 0; if (!w0 || !h0) return null
    const s = Math.min(1, max / Math.max(w0, h0)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s))
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    try { g.drawImage(im, 0, 0, c.width, c.height); return { w: c.width, h: c.height, b: bytesOf(c.toDataURL('image/jpeg', 0.85)) } } catch (e) { return null } // blocked by the browser: the link is shown instead
  }
  const bytesOf = (u) => { const bin = atob(u.slice(u.indexOf(',') + 1)), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a }

  /* ---------- PDF ---------- */
  const WN = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500]
  const WB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,0,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556]
  const CP = { '\u20AC': 128, '\u201A': 130, '\u0192': 131, '\u201E': 132, '\u2026': 133, '\u2020': 134, '\u2021': 135, '\u02C6': 136, '\u2030': 137, '\u0160': 138, '\u2039': 139, '\u0152': 140, '\u017D': 142, '\u2018': 145, '\u2019': 146, '\u201C': 147, '\u201D': 148, '\u2022': 149, '\u2013': 150, '\u2014': 151, '\u02DC': 152, '\u2122': 153, '\u0161': 154, '\u203A': 155, '\u0153': 156, '\u017E': 158, '\u0178': 159 }
  const code = (ch) => { if (CP[ch]) return CP[ch]; const c = ch.codePointAt(0); return (c >= 32 && c < 127) || (c >= 161 && c < 256 && c !== 173) ? c : /^[\u00A0\u2000-\u200A\u202F\u3000]$/.test(ch) ? 32 : ch === '\u2011' || ch === '\u2212' ? 45 : 0 }
  const JOIN = /[\u0590-\u08FF\u0900-\u0DFF\uFB1D-\uFDFF\uFE70-\uFEFC]+/g // scripts whose letters join: kept together as whole words
  const RTL = /^[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null
  const letters = (t) => seg ? Array.from(seg.segment(t), (x) => x.segment) : Array.from(t)
  // cuts a word into pieces: ordinary letters one by one, joined scripts in whole words
  function pieces(t) { const o = []; let i = 0; for (const m of t.matchAll(JOIN)) { o.push(...letters(t.slice(i, m.index)), m[0]); i = m.index + m[0].length } o.push(...letters(t.slice(i))); return o }
  const W = 595.28, H = 841.89, M = 50
  const ST = { h1: { z: 20, b: 1, c: [14, 42, 46], a: 6 }, h2: { z: 14, b: 1, c: [180, 82, 30], s: 8, a: 4 }, h3: { z: 11, b: 1, c: [14, 42, 46], s: 6, a: 2 }, p: { z: 10.5, c: [20, 30, 32], a: 5 }, m: { z: 9, c: [90, 100, 100], a: 4 }, a: { z: 9.5, c: [26, 86, 214], a: 5 } }
  function pdf(B, title) {
    const pages = [], pics = [], glyphs = new Map(); let pg, y
    const g = document.createElement('canvas').getContext('2d'), FONT = '"Segoe UI","Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji","Noto Sans",system-ui,sans-serif'
    const page = () => { pg = { o: [], links: [], pics: new Set() }; pages.push(pg); y = M }
    const room = (h) => { if (y + h > H - M - 12) page() }
    const glyph = (ch, bold, col) => {
      const k = (bold ? 'b' : 'n') + col + ch; let x = glyphs.get(k)
      if (!x) { g.font = (bold ? '700 ' : '400 ') + '100px ' + FONT; x = { ch, bold, col, i: glyphs.size, w: Math.max(1, Math.round(g.measureText(ch).width * 10)) }; glyphs.set(k, x) }
      return x
    }
    // one piece of text -> { w: width in thousandths, c: code } or a drawn letter
    const unit = (ch, s) => { const c = code(ch); return c ? { c, w: (s.b ? WB : WN)[c - 32] } : { g: glyph(ch, s.b, s.c.join()), w: glyph(ch, s.b, s.c.join()).w } }
    const wrap = (t, s, max) => {
      const lines = []
      tidy(t).split('\n').forEach((par) => {
        let line = [], lw = 0; const push = () => { while (line.length && line[line.length - 1].c === 32) line.pop(); lines.push(line); line = []; lw = 0 }
        par.split(/( +)/).forEach((word) => {
          if (!word) return
          let u = pieces(word).map((ch) => unit(ch, s)), ww = u.reduce((a, x) => a + x.w, 0)
          if (/^ +$/.test(word)) { if (line.length && lw + ww <= max) { line.push(...u); lw += ww } return }
          if (lw + ww > max && line.length) push()
          if (ww > max) { u.forEach((x) => { if (lw + x.w > max && line.length) push(); line.push(x); lw += x.w }); return } // a very long word or link
          line.push(...u); lw += ww
        })
        push()
      })
      return lines
    }
    const n2 = (n) => n.toFixed(2), rtl = (u) => !!u.g && RTL.test(u.g.ch)
    function draw(line, x, yy, s) { // yy: baseline from the top
      let o = 'BT ' + s.c.map((v) => (v / 255).toFixed(3)).join(' ') + ' rg 1 0 0 1 ' + n2(x) + ' ' + n2(H - yy) + ' Tm ', f = null, run = '', w = 0
      const flush = () => { if (run) o += '(' + run + ') Tj '; run = '' }
      for (let i = 0; i < line.length; i++) if (rtl(line[i])) { let e = i; for (let q = i; q < line.length && (rtl(line[q]) || line[q].c === 32); q++) if (rtl(line[q])) e = q; line = line.slice(0, i).concat(line.slice(i, e + 1).reverse(), line.slice(e + 1)); i = e }
      line.forEach((u) => {
        const nf = u.g ? 'T' + Math.floor(u.g.i / 250) : s.b ? 'F2' : 'F1', c = u.g ? (u.g.i % 250) + 1 : u.c
        if (nf !== f) { flush(); o += '/' + nf + ' ' + s.z + ' Tf '; f = nf }
        run += c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c === 10 ? '\\n' : c === 13 ? '\\r' : String.fromCharCode(c); w += u.w
      })
      flush(); pg.o.push(o + 'ET'); return (w * s.z) / 1000
    }
    page()
    B.forEach((b) => {
      if (b.k === 'br') { if (pg.o.length) page(); return }
      if (b.k === 'img') {
        const j = b.im && jpeg(b.im, 1400); if (!j) { if (b.u) text({ k: 'a', t: (b.t || 'Picture') + ': ' + b.u, u: b.u }); return }
        const k = Math.min((W - 2 * M) / j.w, 330 / j.h, 0.75), w = j.w * k, h = j.h * k
        room(h + 20); const i = pics.push(j) - 1; pg.pics.add(i)
        pg.o.push('q ' + n2(w) + ' 0 0 ' + n2(h) + ' ' + n2(M) + ' ' + n2(H - y - h) + ' cm /P' + i + ' Do Q'); if (b.u) pg.links.push([M, y, w, h, b.u]); y += h + 6
        if (b.t) text({ k: 'm', t: b.t }); return
      }
      text(b)
    })
    function text(b) {
      const s = ST[b.k] || ST.p, lh = s.z * 1.38, L = wrap(b.k === 'a' ? b.t || b.u : b.t, s, ((W - 2 * M) * 1000) / s.z)
      if (s.s && y > M) y += s.s; if (s.b) room(lh * Math.min(L.length, 3) + 24)
      L.forEach((l) => { room(lh); if (l.length) { const w = draw(l, M, y + s.z, s); if (b.u) pg.links.push([M, y, w, lh, b.u]) } y += lh }); y += s.a || 0
    }
    pages.forEach((p, i) => { pg = p; const s = ST.m; draw(Array.from('Page ' + (i + 1) + ' of ' + pages.length).map((c) => unit(c, s)), M, H - 28, s) })

    // the drawn letters, one small picture each
    const GL = [...glyphs.values()]
    GL.forEach((x) => {
      const c = document.createElement('canvas'), k = 0.6; c.width = Math.max(1, Math.ceil((x.w / 10) * k)); c.height = Math.ceil(125 * k); const q = c.getContext('2d')
      q.fillStyle = '#fff'; q.fillRect(0, 0, c.width, c.height); q.scale(k, k); q.fillStyle = 'rgb(' + x.col + ')'; q.font = (x.bold ? '700 ' : '400 ') + '100px ' + FONT; q.textBaseline = 'alphabetic'; q.fillText(x.ch, 0, 98)
      x.pic = { w: c.width, h: c.height, b: bytesOf(c.toDataURL('image/jpeg', 0.9)) }
    })
    // write the file
    const parts = [], at = []; let len = 0, next = 1
    const put = (d) => { let b = d; if (typeof d === 'string') { b = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) b[i] = d.charCodeAt(i) & 255 } parts.push(b); len += b.length }
    const id = () => next++, obj = (n, d) => { at[n] = len; put(n + ' 0 obj\n'); [].concat(d).forEach(put); put('\nendobj\n') }
    const stream = (n, dict, d) => obj(n, ['<< ' + dict + ' /Length ' + d.length + ' >>\nstream\n', d, '\nendstream'])
    const image = (j) => { const n = id(); stream(n, '/Type /XObject /Subtype /Image /Width ' + j.w + ' /Height ' + j.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', j.b); return n }
    const u16 = (t) => { let o = ''; for (let i = 0; i < t.length; i++) o += t.charCodeAt(i).toString(16).padStart(4, '0'); return o.toUpperCase() }
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
    const cat = id(), tree = id(), info = id(), f1 = id(), f2 = id(), fonts = ['/F1 ' + f1 + ' 0 R', '/F2 ' + f2 + ' 0 R']
    obj(cat, '<< /Type /Catalog /Pages ' + tree + ' 0 R >>'); obj(info, '<< /Title <FEFF' + u16(tidy(title || 'Reddit Monitor')) + '> /Producer (Reddit Monitor) >>')
    obj(f1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); obj(f2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    for (let k = 0; k * 250 < GL.length; k++) {
      const S = GL.slice(k * 250, k * 250 + 250), im = S.map((x) => image(x.pic)), pr = S.map((x, i) => { const n = id(); stream(n, '', x.w + ' 0 d0 q ' + x.w + ' 0 0 1250 0 -270 cm /G' + i + ' Do Q'); return n }), um = id(), em = id(), n = id(); stream(em, '', '600 0 d0'); let map = ''
      for (let i = 0; i < S.length; i += 100) { const C = S.slice(i, i + 100); map += C.length + ' beginbfchar\n' + C.map((x, q) => '<' + (i + q + 1).toString(16).padStart(2, '0') + '> <' + u16(RTL.test(x.ch) ? Array.from(x.ch).reverse().join('') : x.ch) + '>').join('\n') + '\nendbfchar\n' }
      stream(um, '', '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U' + k + ' def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n' + map + 'endcmap CMapName currentdict /CMap defineresource pop end end')
      obj(n, '<< /Type /Font /Subtype /Type3 /FontBBox [0 -270 1300 980] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar 1 /LastChar ' + (S.length + 1) + ' /Widths [' + S.map((x) => x.w).join(' ') + ' 600] /Encoding << /Type /Encoding /Differences [1 ' + S.map((x, i) => '/g' + i).join(' ') + ' /m] >> /CharProcs << ' + pr.map((p, i) => '/g' + i + ' ' + p + ' 0 R').join(' ') + ' /m ' + em + ' 0 R >> /Resources << /XObject << ' + im.map((p, i) => '/G' + i + ' ' + p + ' 0 R').join(' ') + ' >> >> /ToUnicode ' + um + ' 0 R >>')
      fonts.push('/T' + k + ' ' + n + ' 0 R')
    }
    const pn = pics.map(image)
    const kids = pages.map((p) => {
      const cs = id(); stream(cs, '', p.o.join('\n'))
      const an = p.links.filter((l) => /^https?:\/\//i.test(l[4])).map((l) => { const n = id(); obj(n, '<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [' + [l[0], H - l[1] - l[3], l[0] + l[2], H - l[1]].map(n2).join(' ') + '] /A << /S /URI /URI (' + Array.from(enc.encode(l[4]), (c) => c > 126 || c < 33 || c === 40 || c === 41 || c === 92 ? '%' + c.toString(16).toUpperCase().padStart(2, '0') : String.fromCharCode(c)).join('') + ') >> >>'); return n })
      const n = id(); obj(n, '<< /Type /Page /Parent ' + tree + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + cs + ' 0 R /Resources << /Font << ' + fonts.join(' ') + ' >> /XObject << ' + [...p.pics].map((i) => '/P' + i + ' ' + pn[i] + ' 0 R').join(' ') + ' >> >>' + (an.length ? ' /Annots [' + an.map((x) => x + ' 0 R').join(' ') + ']' : '') + ' >>'); return n
    })
    obj(tree, '<< /Type /Pages /Count ' + kids.length + ' /Kids [' + kids.map((x) => x + ' 0 R').join(' ') + '] >>')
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
    const x = (t) => tidy(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), rel = [], media = []; let ni = 0
    const runs = (t, pr) => tidy(t).split('\n').map((l, i) => '<w:r>' + (pr || '') + (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + x(l) + '</w:t></w:r>').join('')
    const link = (u, inner) => { if (!/^https?:\/\//i.test(u || '')) return inner; rel.push('<Relationship Id="r' + (rel.length + 2) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="' + x(u) + '" TargetMode="External"/>'); return '<w:hyperlink r:id="r' + (rel.length + 1) + '">' + inner + '</w:hyperlink>' }
    const LK = '<w:rPr><w:color w:val="1A56D6"/><w:u w:val="single"/></w:rPr>', para = (s, inner) => '<w:p>' + (s ? '<w:pPr><w:pStyle w:val="' + s + '"/></w:pPr>' : '') + inner + '</w:p>'
    const body = B.map((b) => {
      if (b.k === 'br') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
      if (b.k === 'img') {
        const j = b.im && jpeg(b.im, 1400); if (!j) return b.u ? para('', link(b.u, runs((b.t || 'Picture') + ': ' + b.u, LK))) : ''
        ni++; media.push(['word/media/p' + ni + '.jpeg', j.b]); rel.push('<Relationship Id="r' + (rel.length + 2) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p' + ni + '.jpeg"/>')
        const k = Math.min(9525, 5700000 / j.w, 4200000 / j.h), cx = Math.round(j.w * k), cy = Math.round(j.h * k), alt = x(b.t || 'Picture')
        return para('', '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + ni + '" name="Picture ' + ni + '" descr="' + alt + '"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="' + ni + '" name="p' + ni + '.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="r' + (rel.length + 1) + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>') + (b.t ? para('Small', runs(b.t)) : '')
      }
      if (b.k === 'a') return para('', link(b.u, runs(b.t || b.u, LK)))
      return para({ h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', m: 'Small' }[b.k] || '', runs(b.t))
    }).join('')
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/package/2006/relationships', D = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
    const sty = (i, n, z, c, bold, bf, lvl) => '<w:style w:type="paragraph" w:styleId="' + i + '"><w:name w:val="' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>' + (bold ? '<w:keepNext/>' : '') + '<w:spacing w:before="' + bf + '" w:after="80"/>' + (lvl == null ? '' : '<w:outlineLvl w:val="' + lvl + '"/>') + '</w:pPr><w:rPr>' + (bold ? '<w:b/>' : '') + '<w:color w:val="' + c + '"/><w:sz w:val="' + z + '"/></w:rPr></w:style>'
    return zip([
      ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="' + CT + 'document.main+xml"/><Override PartName="/word/styles.xml" ContentType="' + CT + 'styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
      ['_rels/.rels', X + '<Relationships xmlns="' + R + '"><Relationship Id="r1" Type="' + D + '/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
      ['docProps/core.xml', X + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + x(title || '') + '</dc:title></cp:coreProperties>'],
      ['word/document.xml', X + '<w:document ' + NS + ' xmlns:r="' + D + '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'],
      ['word/styles.xml', X + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + sty('Heading1', 'heading 1', 40, '0E2A2E', 1, 0, 0) + sty('Heading2', 'heading 2', 28, 'B4521E', 1, 200, 1) + sty('Heading3', 'heading 3', 23, '0E2A2E', 1, 160, 2) + sty('Small', 'Small text', 18, '5A6464', 0, 0) + '</w:styles>'],
      ['word/_rels/document.xml.rels', X + '<Relationships xmlns="' + R + '"><Relationship Id="r1" Type="' + D + '/styles" Target="styles.xml"/>' + rel.join('') + '</Relationships>'],
    ].concat(media), CT + 'document')
  }

  function save(name, blob) { const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000) }
  // all three files of one document, ready to download
  function files(name, B, title) {
    const t = txt(B), p = pdf(B, title), d = docx(B, title); d.rmText = t // (the Downloads box shows a Word file by its text)
    return { name, text: t, pages: p.rmPages, pdf: p, docx: d, txt: new Blob(['\uFEFF' + t], { type: 'text/plain;charset=utf-8' }) }
  }
  window.RMF = { txt, pdf, docx, files, save }

  /* ---------- jobs ---------- */
  const J = {}; let shown = '', hideT = 0
  const css = document.createElement('style')
  css.textContent = '.rmj{margin:10px 0 0;padding:12px 14px;border-radius:12px;border:1px solid var(--ln,#d7e2e1);background:var(--blbg,#eef4f4);color:var(--tx,#0E2A2E);font-size:14px}.rmj b{font-weight:700}.rmj .rmj-p{height:10px;border-radius:9px;background:rgba(128,140,140,.3);overflow:hidden;margin-top:8px}.rmj .rmj-p i{display:block;height:100%;min-width:4%;background:var(--accent,#FF5A1F);border-radius:9px;transition:width .25s}.rmj.ok{background:#e2f6ea;border-color:#1e8a5e;color:#0f4d33}.rmj.ok .rmj-p i{background:#1e8a5e}.rmj.bad{background:#fde7e7;border-color:#c0392b;color:#8a1c1c}.rmj-a{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.rmj-a button{margin:0}'
    + 'html[data-theme=dark] .rmj{background:#17272b;border-color:#33433f;color:#e8f0ef}html[data-theme=dark] .rmj.ok{background:#10331f;border-color:#2fa873;color:#c9f3dc}html[data-theme=dark] .rmj.bad{background:#3a1616;border-color:#d05a4c;color:#ffd6d0}'
    + 'html body button.rmj-done.rmj-done.rmj-done{background:#1e8a5e!important;border-color:#1e8a5e!important;color:#fff!important}button.rmj-done::before{content:"\\2713\\00a0";font-weight:800}'
    + '#rmj-f{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:960;width:460px;max-width:calc(100vw - 24px);box-shadow:0 14px 40px rgba(0,0,0,.28);margin:0}#rmj-f[hidden]{display:none}body.ui-hasbb #rmj-f{bottom:calc(84px + env(safe-area-inset-bottom))}'
  document.head.appendChild(css)
  const cls = (j) => 'rmj' + (j.st === 'ok' ? ' ok' : j.st === 'bad' ? ' bad' : '')
  function inner(j, float) {
    const k = esc(j.key), f = j.files, pct = j.st === 'ok' ? 100 : j.total ? Math.round((j.n / j.total) * 100) : 0
    return '<div role="status"><b>' + (j.st === 'ok' ? '&#10003; ' : '') + esc(j.text) + '</b>' + (j.st === 'run' ? ' <span>' + pct + '%. Please keep this page open.</span>' : '') + '</div>'
      + (j.st === 'bad' ? '' : '<div class="rmj-p" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="' + esc(j.text) + '"><i style="width:' + pct + '%"></i></div>')
      + (f || (float && j.st !== 'run') ? '<div class="rmj-a">' + (f ? '<button type="button" class="p sm" data-rmjk="' + k + '" data-get="pdf">Download PDF</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="docx">Download Word</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="txt">Download text (.txt)</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="copy">Copy all the text</button>' : '') + (float && j.st !== 'run' ? '<button type="button" class="sm" data-get="hide">Close</button>' : '') + '</div>' : '')
  }
  const inView = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 80 && r.top < innerHeight - 40 }
  function paint() {
    let vis = false
    document.querySelectorAll('[data-rmj]').forEach((e) => { const j = J[e.dataset.rmj]; e.hidden = !j; if (!j) return; const h = inner(j); if (e._h !== h) { e._h = h; e.className = cls(j); e.innerHTML = h } if (j.key === shown && inView(e)) vis = true })
    let f = document.getElementById('rmj-f'); const j = J[shown]
    if (!f) { if (!j) return; f = document.createElement('div'); f.id = 'rmj-f'; document.body.appendChild(f) }
    f.hidden = !j || vis; if (f.hidden) return
    const h = inner(j, true); if (f._h !== h) { f._h = h; f.className = cls(j); f.innerHTML = h }
  }
  function start(key, text) {
    const j = (J[key] = { key, st: 'run', n: 0, total: 0, text, files: null }); shown = key; clearTimeout(hideT); paint()
    const live = () => J[key] === j
    return {
      step(n, total, t) { j.n = n; j.total = total; if (t) j.text = t; if (live()) paint() },
      done(t, fl) { j.st = 'ok'; j.text = t; j.files = fl || null; if (live()) { paint(); if (!fl) hideT = setTimeout(() => { if (shown === key && J[key] === j) { shown = ''; paint() } }, 12000) } },
      fail(t) { j.st = 'bad'; j.text = t; if (live()) paint() },
    }
  }
  const slot = (key) => { const j = J[key]; return '<div data-rmj="' + esc(key) + '" class="' + (j ? cls(j) : 'rmj') + '"' + (j ? '' : ' hidden') + '>' + (j ? inner(j) : '') + '</div>' }
  const running = (key) => key ? !!(J[key] && J[key].st === 'run') : Object.values(J).some((j) => j.st === 'run')
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button[data-get]'); if (!b) return
    if (b.dataset.get === 'hide') { shown = ''; return paint() }
    const j = J[b.dataset.rmjk], f = j && j.files; if (!f) return
    if (b.dataset.get === 'copy') { (navigator.clipboard ? navigator.clipboard.writeText(f.text) : Promise.reject()).then(() => window.toast && window.toast('All the text is copied')).catch(() => alert('The browser did not allow copying. Download the text file instead.')); return }
    save(f.name + '.' + b.dataset.get, f[b.dataset.get])
  })
  let tm = 0; const soon = () => { if (!tm) tm = setTimeout(() => { tm = 0; if (Object.keys(J).length) paint() }, 80) }
  addEventListener('scroll', soon, { passive: true, capture: true }); addEventListener('resize', soon); addEventListener('rmj-drawn', soon)
  window.RMJ = { start, slot, running, paint, clear: (k) => { delete J[k]; if (shown === k) shown = ''; paint() }, get: (k) => J[k] || null }
})()
