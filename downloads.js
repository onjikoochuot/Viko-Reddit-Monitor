/* Downloads box (top right): every file the app makes shows here with its progress, where it was saved, and a button to open it.
   Where files go is the person's choice (remembered on this device): ask each time, always one folder, or the browser's own Downloads.
   Every download in the app ends in a click on a link with a "download" name, so that one click is caught here and nothing else has to change.
   If the browser cannot choose folders (Firefox, Safari, phones) or anything goes wrong, the file downloads the normal way. */
(function () {
  'use strict'
  const MODE = 'rm_dl_mode', KEEP = 10, canAsk = () => typeof window.showSaveFilePicker === 'function', canDir = () => typeof window.showDirectoryPicker === 'function'
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const D = (window.RMDL = { items: [], open: false, dir: null })
  let seq = 0
  const signedIn = () => { try { return !!(0, eval)('typeof me!=="undefined"&&me') } catch (e) { return false } }
  function mode() {
    let m = null; try { m = localStorage.getItem(MODE) } catch (e) {}
    if (m === 'folder') return D.dir ? 'folder' : canAsk() ? 'ask' : 'browser'
    if (m === 'browser' || !canAsk()) return 'browser'
    return 'ask'
  }
  const setMode = (m) => { try { localStorage.setItem(MODE, m) } catch (e) {} paint() }

  /* ---------- the chosen folder is remembered between visits ---------- */
  function idb(how, val) {
    return new Promise((ok, no) => {
      const q = indexedDB.open('rm_downloads', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onerror = () => no(q.error)
      q.onsuccess = () => { const t = q.result.transaction('kv', how === 'get' ? 'readonly' : 'readwrite'), s = t.objectStore('kv'), r = how === 'get' ? s.get('dir') : s.put(val, 'dir'); t.oncomplete = () => { q.result.close(); ok(r.result) }; t.onerror = () => no(t.error) }
    })
  }
  if (canDir()) idb('get').then((h) => { if (h && !D.dir) { D.dir = h; paint() } }).catch(() => {})
  async function pickDir() {
    try { D.dir = await window.showDirectoryPicker({ id: 'rm-reports', mode: 'readwrite', startIn: 'downloads' }) } catch (e) { if (!e || e.name !== 'AbortError') say('Could not use that folder. Pick another one.'); return paint() }
    idb('put', D.dir).catch(() => {}); setMode('folder')
  }
  const say = (m) => { try { window.toast(m) } catch (e) {} }

  /* ---------- catching the download click ---------- */
  const blobs = new Map(), cou = URL.createObjectURL, rou = URL.revokeObjectURL
  URL.createObjectURL = function (b) { const u = cou.apply(URL, arguments); if (b instanceof Blob) blobs.set(u, b); return u }
  URL.revokeObjectURL = function (u) { blobs.delete(u); return rou.apply(URL, arguments) }
  const isDl = (a) => a && a.hasAttribute && a.hasAttribute('download') && !a.dataset.rmdl && /^(blob:|https?:|data:)/.test(a.href || '') && signedIn()
  const click0 = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (isDl(this)) return take(this); return click0.apply(this, arguments) }
  const disp0 = EventTarget.prototype.dispatchEvent
  HTMLAnchorElement.prototype.dispatchEvent = function (e) { if (e && e.type === 'click' && !this.isConnected && isDl(this)) { take(this); return true } return disp0.apply(this, arguments) }
  document.addEventListener('click', (e) => { const a = e.target && e.target.closest && e.target.closest('a[download]'); if (isDl(a) && !e.defaultPrevented) { e.preventDefault(); take(a) } }, true)

  function take(a) {
    const it = { id: ++seq, name: a.download || 'file', url: a.href, blob: blobs.get(a.href) || null, st: 'work', pct: 0, where: '' }
    D.items.unshift(it); D.items.splice(KEEP).forEach((x) => { x.blob = null }); D.open = true; paint()
    run(it)
  }
  // the save box: it knows the kind of file, so a name typed without an ending still gets it ("offer" is saved as "offer.pdf")
  const KIND = { pdf: ['PDF', 'application/pdf'], docx: ['Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], doc: ['Word', 'application/msword'], xlsx: ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], xls: ['Excel', 'application/vnd.ms-excel'], csv: ['CSV', 'text/csv'], txt: ['Text', 'text/plain'], md: ['Text', 'text/markdown'], html: ['Web page', 'text/html'], json: ['JSON', 'application/json'], zip: ['ZIP', 'application/zip'], png: ['Picture', 'image/png'], jpg: ['Picture', 'image/jpeg'], jpeg: ['Picture', 'image/jpeg'], webp: ['Picture', 'image/webp'], svg: ['Picture', 'image/svg+xml'] }
  const extOf = (n) => ((String(n).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || '').toLowerCase()
  async function askWhere(it) {
    const x = extOf(it.name), k = KIND[x], o = { id: 'rm-reports', suggestedName: it.name, startIn: 'downloads' }
    if (k) { o.types = [{ description: k[0] + ' file', accept: { [k[1]]: ['.' + x] } }]; o.excludeAcceptAllOption = true }
    const f = await window.showSaveFilePicker(o), got = extOf(f.name)
    if (!x || got === x || (/^jpe?g$/.test(x) && /^jpe?g$/.test(got))) return f
    // some browsers still leave the ending out: a file like that does not open, so save it the normal way with its full name
    it.name = f.name + '.' + x
    try { if (!(await f.getFile()).size && f.remove) await f.remove() } catch (e) { /* the empty one stays */ }
    return null
  }
  async function run(it) {
    // the question "where?" comes first, while the browser still counts this as the person's own click
    let file = null; const m = mode()
    if (m === 'ask') {
      try { file = await askWhere(it) }
      catch (e) { if (e && e.name === 'AbortError') { try { await body(it) } catch (x) {} it.st = it.blob ? 'cancel' : 'err'; return paint() } } // closed without choosing; any other reason: the normal way
    }
    try {
      await body(it)
      if (m === 'folder') file = await inFolder(it)
      if (file) { await write(it, file); it.where = m === 'folder' ? 'in ' + D.dir.name : 'as ' + file.name; it.name = file.name } else { native(it); it.where = "in your browser's Downloads folder" }
      it.st = 'ok'; it.pct = 100
    } catch (e) {
      if (it.blob) { try { native(it); it.st = 'ok'; it.pct = 100; it.where = "in your browser's Downloads folder (the chosen place did not work)" } catch (x) { it.st = 'err' } } else it.st = 'err'
    }
    paint()
  }
  // the file's content: already in the page, or fetched with real progress
  async function body(it) {
    if (it.blob) return
    const r = await fetch(it.url); if (!r.ok) throw new Error('HTTP ' + r.status)
    const total = +r.headers.get('content-length') || 0, type = r.headers.get('content-type') || ''
    if (!r.body || !total) { it.blob = await r.blob(); return }
    const rd = r.body.getReader(), parts = []; let n = 0
    for (;;) { const x = await rd.read(); if (x.done) break; parts.push(x.value); n += x.value.length; it.pct = Math.min(95, Math.round((n / total) * 95)); bar(it) }
    it.blob = new Blob(parts, { type })
  }
  async function inFolder(it) {
    const o = { mode: 'readwrite' }
    if ((await D.dir.queryPermission(o)) !== 'granted' && (await D.dir.requestPermission(o)) !== 'granted') throw new Error('not allowed')
    // never write over an older file with the same name
    const i = it.name.lastIndexOf('.'), b = i > 0 ? it.name.slice(0, i) : it.name, x = i > 0 ? it.name.slice(i) : ''
    for (let k = 1; k < 500; k++) { const n = k === 1 ? it.name : b + ' (' + k + ')' + x; try { await D.dir.getFileHandle(n) } catch (e) { if (e && e.name === 'NotFoundError') return D.dir.getFileHandle(n, { create: true }); throw e } }
    throw new Error('too many files with this name')
  }
  async function write(it, file) {
    const w = await file.createWritable(), size = it.blob.size, step = 1 << 20
    try { for (let i = 0; i < size; i += step) { await w.write(it.blob.slice(i, i + step)); it.pct = Math.min(99, Math.round(((i + step) / size) * 100)); bar(it) } } catch (e) { try { await w.abort() } catch (x) {} throw e }
    await w.close()
  }
  function native(it) { const a = document.createElement('a'), u = cou.call(URL, it.blob); a.dataset.rmdl = '1'; a.href = u; a.download = it.name; document.body.appendChild(a); click0.call(a); a.remove(); setTimeout(() => rou.call(URL, u), 60000) }

  /* ---------- open a file: shown in a new tab; files a browser cannot show (Excel, Word) open as plain text ---------- */
  async function view(id) {
    const it = D.items.find((x) => x.id === id); if (!it || !it.blob) return
    const ext = (it.name.match(/\.([a-z0-9]+)$/i) || [])[1] || '', tab = window.open('', '_blank'); let b = it.blob
    const text = (t) => new Blob(['﻿' + t], { type: 'text/plain;charset=utf-8' })
    try {
      if (b.rmText) b = text(b.rmText)
      else if (/^pdf$/i.test(ext)) b = new Blob([b], { type: 'application/pdf' })
      else if (/^(png|jpe?g|gif|webp)$/i.test(ext)) b = new Blob([b], { type: 'image/' + ext.toLowerCase().replace('jpg', 'jpeg') })
      else if (/^xlsx?$/i.test(ext) && window.XLSX) { const wb = window.XLSX.read(await b.arrayBuffer(), { type: 'array' }); b = text(wb.SheetNames.map((n) => n.toUpperCase() + '\n\n' + window.XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: '  |  ' })).join('\n\n\n')) }
      else if (/^(doc|html?)$/i.test(ext)) { const d = new DOMParser().parseFromString(await b.text(), 'text/html'); d.querySelectorAll('style,script').forEach((x) => x.remove()); d.querySelectorAll('p,h1,h2,h3,tr,li,br').forEach((x) => x.append('\n')); d.querySelectorAll('td,th').forEach((x) => x.append('  |  ')); b = text(d.body.textContent) }
      else b = text((await b.text()).replace(/^﻿/, ''))
    } catch (e) { if (tab) tab.close(); return say('This file cannot be shown here. Open it from the folder it was saved in.') }
    const u = cou.call(URL, b); if (tab) tab.location.href = u; else say('The browser blocked the new tab. Allow pop-ups for this site, then press Open again.'); setTimeout(() => rou.call(URL, u), 600000)
  }
  async function again(id) {
    const it = D.items.find((x) => x.id === id); if (!it) return
    if (it.st === 'err' && !it.blob) { it.st = 'work'; it.pct = 0; paint(); return run(it) }
    if (!canAsk()) { native(it); it.st = 'ok'; it.where = "in your browser's Downloads folder"; return paint() }
    try { const f = await askWhere(it); if (!f) { native(it); it.st = 'ok'; it.pct = 100; it.where = "in your browser's Downloads folder"; return paint() } it.st = 'work'; it.pct = 0; paint(); await write(it, f); it.st = 'ok'; it.pct = 100; it.name = f.name; it.where = 'as ' + f.name } catch (e) { if (!e || e.name !== 'AbortError') it.st = 'err' }
    paint()
  }

  /* ---------- the box ---------- */
  const css = document.createElement('style')
  css.textContent = '#rmdl{position:fixed;top:70px;right:16px;z-index:9997;width:360px;max-width:calc(100vw - 24px);max-height:70vh;overflow:auto;background:var(--surface,#fff);color:var(--tx,#0E2A2E);border:1px solid var(--ln,#d7e2e1);border-radius:14px;box-shadow:0 16px 44px rgba(0,0,0,.24);padding:14px}html[data-theme=dark] #rmdl{background:#141f22;color:#e8f0ef;border-color:#33433f}#rmdl[hidden],#rmdl_b[hidden]{display:none!important}@media(max-width:700px){header #rmdl_b{width:42px;min-width:42px;padding:0;justify-content:center;flex:none}header #xui{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}'
    + '.rmdl-h{display:flex;align-items:center;gap:8px;margin-bottom:8px}.rmdl-h b{flex:1;font-size:16px}.rmdl-i{border-top:1px solid var(--ln,#d7e2e1);padding:10px 0}.rmdl-n{font-weight:700;font-size:14px;overflow-wrap:anywhere}.rmdl-s{font-size:13px;opacity:.8;margin:2px 0 6px}.rmdl-p{height:6px;border-radius:9px;background:rgba(128,140,140,.28);overflow:hidden;margin:6px 0}.rmdl-p i{display:block;height:100%;background:var(--gr,#1E8A5E);transition:width .2s}.rmdl-a{display:flex;gap:6px;flex-wrap:wrap}.rmdl-w{border-top:1px solid var(--ln,#d7e2e1);padding-top:10px;font-size:13px}.rmdl-w select{width:100%;margin:4px 0 6px}'
  document.head.appendChild(css)
  const ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>'
  const bar = (it) => { const e = document.querySelector('#rmdl [data-id="' + it.id + '"] .rmdl-p i'); if (e) e.style.width = it.pct + '%' }
  const SAYS = { work: 'Saving…', cancel: 'Not saved: no place was chosen', err: 'The download did not work' }
  function paint() {
    let el = document.getElementById('rmdl'), b = document.getElementById('rmdl_b')
    const bell = document.getElementById('bell')
    if (!b && bell) { b = document.createElement('button'); b.id = 'rmdl_b'; b.type = 'button'; b.className = bell.className; b.title = 'Downloads'; b.setAttribute('aria-label', 'Downloads'); b.innerHTML = ICON; b.onclick = () => { D.open = !D.open; paint() }; bell.parentNode.insertBefore(b, bell) }
    if (b) { b.hidden = !D.items.length; b.setAttribute('aria-expanded', D.open ? 'true' : 'false') }
    if (!el) { el = document.createElement('section'); el.id = 'rmdl'; el.setAttribute('aria-label', 'Downloads'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); el.addEventListener('click', act); el.addEventListener('change', (e) => { if (e.target.tagName !== 'SELECT') return; if (e.target.value === 'folder' && !D.dir) pickDir(); else setMode(e.target.value) }) }
    el.hidden = !(D.open && D.items.length); if (el.hidden) return
    const m = mode(), opt = (v, t) => '<option value="' + v + '"' + (m === v ? ' selected' : '') + '>' + t + '</option>'
    el.innerHTML = '<div class="rmdl-h"><b>Downloads</b><button type="button" class="sm" data-do="close">Close</button></div>'
      + D.items.map((it) => '<div class="rmdl-i" data-id="' + it.id + '"><div class="rmdl-n">' + esc(it.name) + '</div>' + (it.st === 'work' ? '<div class="rmdl-p" role="progressbar" aria-label="Saving"><i style="width:' + it.pct + '%"></i></div>' : '') + '<div class="rmdl-s">' + (it.st === 'ok' ? 'Saved ' + esc(it.where) : SAYS[it.st]) + '</div>'
        + (it.st === 'work' ? '' : '<div class="rmdl-a">' + (it.blob ? '<button type="button" class="sm p" data-do="open">Open</button>' : '') + (it.blob || it.st === 'err' ? '<button type="button" class="sm" data-do="again">' + (it.st === 'err' ? 'Try again' : it.st === 'cancel' || canAsk() ? 'Save as…' : 'Download again') + '</button>' : '') + '</div>') + '</div>').join('')
      + (canAsk() ? '<div class="rmdl-w"><label>Where to save files<select aria-label="Where to save files">' + opt('ask', 'Ask me every time') + (canDir() ? opt('folder', D.dir ? 'Always in the folder: ' + esc(D.dir.name) : 'Always in one folder (choose it)') : '') + opt('browser', "The browser's Downloads folder") + '</select></label>' + (canDir() && D.dir ? '<button type="button" class="sm" data-do="dir">Choose another folder</button>' : '') + '</div>' : '')
  }
  function act(e) {
    const b = e.target.closest('button[data-do]'); if (!b) return
    const box = b.closest('[data-id]'), id = box ? +box.dataset.id : 0, d = b.dataset.do
    if (d === 'close') { D.open = false; paint() } else if (d === 'dir') pickDir(); else if (d === 'open') view(id); else if (d === 'again') again(id)
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && D.open) { D.open = false; paint() } })
  Object.assign(D, { view, again, pickDir, setMode, paint })
})()
