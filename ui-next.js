/* New design (preview) switch + command menu (Ctrl+K / Cmd+K).
   ?ui=new turns the new design on, ?ui=old turns it off; the choice is remembered on this device. */
(function () {
  'use strict'
  const KEY = 'rm_ui'
  let on = false
  try {
    const q = new URLSearchParams(location.search).get('ui')
    if (q === 'new') localStorage.setItem(KEY, 'new')
    if (q === 'old') localStorage.removeItem(KEY)
    on = localStorage.getItem(KEY) === 'new'
  } catch (e) {}
  const root = document.documentElement
  if (on) {
    root.setAttribute('data-ui', 'new')
    const f = document.createElement('link'); f.rel = 'stylesheet'; f.href = 'https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5/index.css'; document.head.appendChild(f)
  }
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'ui-next.css?v=4'; document.head.appendChild(l)
  const last = () => document.head.appendChild(l) // keep the new design's rules after every other style block
  document.addEventListener('DOMContentLoaded', last); window.addEventListener('load', last)
  function setUi(v) { try { if (v) localStorage.setItem(KEY, 'new'); else localStorage.removeItem(KEY) } catch (e) {} location.replace(location.pathname + location.hash) }
  window.uiNext = { on: () => on, set: setUi }

  /* ---------- command menu ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  let box = null, sel = 0, items = []
  function sources() {
    const out = []
    const navs = [...document.querySelectorAll('#nv button')]
    const skip = /^(sign out|change password|alert me of problems)$/i, seen = new Set()
    navs.forEach((b) => { const t = (b.textContent || '').replace(/\s+/g, ' ').trim(); if (t && !skip.test(t) && !seen.has(t)) { seen.add(t); out.push({ g: 'Pages', t, run: () => b.click() }) } })
    let ST = null; try { ST = (0, eval)('typeof ST !== "undefined" ? ST : null') } catch (e) {}
    if (ST && Array.isArray(ST.brands)) {
      ST.brands.filter((b) => !b.trashed_at).slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).forEach((b) => out.push({
        g: 'Brands', t: b.name, d: b.status === 'live' ? 'live' : 'draft', k: b.archived_at ? 'Archived' : b.status === 'live' ? 'Live' : 'Draft',
        run: () => { ST.tab = 'brands'; ST.bid = b.id; ST.panel = ''; ST.asUser = null; if (typeof window.draw === 'function') window.draw(); window.scrollTo(0, 0) },
      }))
    }
    if (ST && ST.bid && typeof window.pn === 'function') {
      [['notes', 'Notes and docs'], ['drafts', 'Drafts'], ['add', 'Add work'], ['import', 'Import or paste tasks'], ['archive', 'Archive'], ['trash', 'Trash'], ['round', 'Show or hide old work'], ['deadlines', 'Deadlines']]
        .forEach(([k, t]) => out.push({ g: 'This brand', t, run: () => window.pn(k) }))
    }
    const act = (t, f, k) => out.push({ g: 'Actions', t, k, run: f })
    if (typeof window.rfrNow === 'function') act('Refresh data', () => window.rfrNow({}))
    if (typeof window.thmToggle === 'function') act(root.getAttribute('data-theme') === 'dark' ? 'Switch to light mode' : 'Switch to dark mode', () => window.thmToggle())
    act(on ? 'Go back to the old design' : 'Try the new design', () => setUi(!on))
    if (typeof window.pwChange === 'function') act('Change password', () => window.pwChange())
    if (typeof window.signOut === 'function') act('Sign out', () => window.signOut())
    return out
  }
  function score(t, q) {
    t = t.toLowerCase(); if (!q) return 1
    if (t.startsWith(q)) return 3; if (t.includes(' ' + q)) return 2.5; if (t.includes(q)) return 2
    let i = 0; for (const c of t) { if (c === q[i]) i++; if (i === q.length) return 1 } return 0
  }
  function render() {
    const q = box.querySelector('.xk-in').value.trim().toLowerCase()
    const all = sources().map((x) => Object.assign(x, { s: score(x.t, q) })).filter((x) => x.s > 0)
    if (q) all.sort((a, b) => b.s - a.s)
    items = all.slice(0, 60); if (sel >= items.length) sel = Math.max(0, items.length - 1)
    let g = '', h = ''
    items.forEach((x, i) => {
      if (!q && x.g !== g) { g = x.g; h += '<div class="xk-g">' + esc(g) + '</div>' }
      h += '<div class="xk-it' + (i === sel ? ' on' : '') + '" data-i="' + i + '" role="option" aria-selected="' + (i === sel) + '">' + (x.d ? '<span class="xk-d ' + x.d + '"></span>' : '') + '<span>' + esc(x.t) + '</span>' + (x.k || q ? '<span class="xk-k">' + esc(x.k || x.g) + '</span>' : '') + '</div>'
    })
    box.querySelector('.xk-list').innerHTML = h || '<div class="xk-empty">Nothing matches. Try a brand name or a page.</div>'
    const o = box.querySelector('.xk-it.on'); if (o) o.scrollIntoView({ block: 'nearest' })
  }
  function close() { if (box) { box.remove(); box = null } }
  function go(i) { const x = items[i]; close(); if (x) setTimeout(() => x.run(), 0) }
  function open() {
    if (box) return close()
    sel = 0
    box = document.createElement('div'); box.className = 'xk-back'
    box.innerHTML = '<div class="xk-box" role="dialog" aria-label="Search and jump"><input class="xk-in" placeholder="Search brands, pages and actions…" aria-label="Search"><div class="xk-list" role="listbox"></div><div class="xk-foot"><span><span class="xk-kbd">↑</span> <span class="xk-kbd">↓</span> to move</span><span><span class="xk-kbd">Enter</span> to open</span><span><span class="xk-kbd">Esc</span> to close</span></div></div>'
    document.body.appendChild(box)
    const inp = box.querySelector('.xk-in')
    inp.addEventListener('input', () => { sel = 0; render() })
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); render() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render() }
      else if (e.key === 'Enter') { e.preventDefault(); go(sel) }
      else if (e.key === 'Escape') { e.preventDefault(); close() }
    })
    box.addEventListener('mousedown', (e) => { if (e.target === box) close() })
    box.addEventListener('click', (e) => { const it = e.target.closest('.xk-it'); if (it) go(+it.dataset.i) })
    render(); inp.focus()
  }
  window.uiNext.palette = open
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); open(); return }
    if (!on || e.ctrlKey || e.metaKey || e.altKey) return
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    if (e.key === '/' && !typing) { const s = document.getElementById('tq') || document.querySelector('main input[type=search],main input[placeholder^="Search"]'); if (s) { e.preventDefault(); s.focus() } }
  })

  /* ---------- header buttons ---------- */
  function addButtons() {
    const h = document.querySelector('header'); if (!h || document.getElementById('xui')) return
    const who = document.getElementById('who')
    if (on) {
    const k = document.createElement('button'); k.id = 'xk'; k.type = 'button'; k.setAttribute('aria-label', 'Search and jump (Ctrl+K)')
    k.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="xk-lbl" style="margin-right:auto">Search or jump to…</span><kbd>Ctrl K</kbd>'; k.onclick = open
    if (who && who.nextSibling) h.insertBefore(k, who.nextSibling); else h.appendChild(k)
    }
    const u = document.createElement('button'); u.id = 'xui'; u.type = 'button'
    u.textContent = on ? 'Old design' : 'Try the new design'
    u.title = on ? 'Go back to the old design' : 'Preview the new design (you can switch back any time)'
    u.onclick = () => setUi(!on)
    const so = document.getElementById('so'); h.insertBefore(u, so || null)
    if (on) {
      const m = document.createElement('button'); m.id = 'xme'; m.type = 'button'; m.setAttribute('aria-label', 'Your account'); m.setAttribute('aria-haspopup', 'menu')
      const ini = () => { const w = (document.getElementById('who') || {}).textContent || ''; return (w.trim()[0] || 'U').toUpperCase() }
      m.textContent = ini(); setTimeout(() => { m.textContent = ini() }, 2500)
      m.onclick = (e) => {
        e.stopPropagation(); const old = document.querySelector('.xme-pop'); if (old) return old.remove()
        const p = document.createElement('div'); p.className = 'xme-pop'; p.setAttribute('role', 'menu')
        const w = (document.getElementById('who') || {}).textContent || ''
        p.innerHTML = '<div class="xme-h">' + esc(w) + '</div>'
        const add = (t, f) => { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = t; b.onclick = () => { p.remove(); f() }; p.appendChild(b) }
        if (typeof window.pwChange === 'function') add('Change password', () => window.pwChange())
        add('Go back to the old design', () => setUi(false))
        if (typeof window.signOut === 'function' && document.getElementById('so') && document.getElementById('so').style.display !== 'none') add('Sign out', () => window.signOut())
        document.body.appendChild(p)
        const off = (ev) => { if (!p.contains(ev.target)) { p.remove(); document.removeEventListener('mousedown', off) } }
        setTimeout(() => document.addEventListener('mousedown', off), 0)
        p.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { p.remove(); m.focus() } })
        const f = p.querySelector('button'); if (f) f.focus()
      }
      h.appendChild(m)
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButtons); else addButtons()
})()
