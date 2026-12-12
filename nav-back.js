/* Back button for the whole app: remembers where you were (page, brand, open panel) and takes you back,
   from the ← Back button in the top bar, the browser/mouse back button, or Alt+Left. Saves nothing. */
(function () {
  'use strict'
  if (typeof window.draw !== 'function') return
  const S = () => { try { return (0, eval)('typeof ST!=="undefined"?ST:null') } catch (e) { return null } }
  const token = () => { const s = S(); return !!(s && (s.tok || s.ctok)) || /#(open|c|r)=/.test(location.hash) }
  const key = (s) => [s.tab || '', s.bid || '', s.panel || '', s.asUser || ''].join('|')
  const snap = (s) => ({ tab: s.tab, bid: s.bid || null, panel: s.panel || '', asUser: s.asUser || null, y: window.scrollY })
  let last = null, restoring = false, depth = 0
  try { const s0 = S(); if (s0 && !token()) { last = snap(s0); depth = (history.state && history.state.rmN) || 0; history.replaceState(Object.assign({}, history.state || {}, { rm: last, rmN: depth }), '') } } catch (e) {}
  const d0 = window.draw
  window.draw = function (soft) {
    const s = S()
    const before = s && last
    const r = d0.apply(this, arguments)
    try {
      if (s && !token()) {
        const now = snap(s), k = key(now)
        if (!last) { last = now; history.replaceState(Object.assign({}, history.state || {}, { rm: now }), '') }
        else if (!restoring && k !== key(last)) {
          last.y = before ? before.y : 0
          history.replaceState(Object.assign({}, history.state || {}, { rm: Object.assign({}, last, { y: window.scrollY }) }), '')
          depth++; history.pushState({ rm: now, rmN: depth }, ''); last = now
        } else last = Object.assign(last, { y: window.scrollY })
        btn()
      }
    } catch (e) {}
    return r
  }
  addEventListener('popstate', (e) => {
    const st = e.state && e.state.rm, s = S(); if (!st || !s || token()) return
    restoring = true
    try { s.tab = st.tab; s.bid = st.bid; s.panel = st.panel; s.asUser = st.asUser; depth = e.state.rmN || 0; window.draw(); last = snap(s); setTimeout(() => window.scrollTo(0, st.y || 0), 30) } finally { restoring = false }
    btn()
  })
  // where Back goes when there is no earlier step: up one level (open panel -> brand -> Brands list -> Overview)
  function upOf(s) {
    if (s.asUser) return () => { s.asUser = null }
    if (s.panel) return () => { s.panel = '' }
    if (s.bid) return () => { s.bid = null }
    if (s.tab && s.tab !== 'overview') return () => { s.tab = 'overview'; s.bid = null; s.panel = '' }
    return null
  }
  function goBack() {
    if (depth > 0) return history.back()
    const s = S(); const up = s && upOf(s); if (!up) return
    up(); window.draw(); window.scrollTo(0, 0)
  }
  window.rmBack = goBack
  addEventListener('keydown', (e) => { if (e.altKey && e.key === 'ArrowLeft' && !/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) { e.preventDefault(); goBack() } })
  function btn() {
    if (token()) return // client and work-link pages have their own navigation
    const h = document.querySelector('header'); if (!h) return
    let b = document.getElementById('xback')
    if (!b) {
      b = document.createElement('button'); b.id = 'xback'; b.type = 'button'; b.title = 'Back (Alt+Left)'; b.setAttribute('aria-label', 'Back')
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg><span>Back</span>'
      b.onclick = goBack
      const logo = h.querySelector('.logo'); h.insertBefore(b, logo || h.firstChild)
    }
    const s = S(); b.hidden = !(depth > 0 || (s && upOf(s)))
    // a second Back at the top of the page itself, next to the title (in both designs)
    const app = document.getElementById('app')
    if (app && !b.hidden && !app.querySelector('.xback2')) {
      const k = document.createElement('button'); k.type = 'button'; k.className = 'xback2 sm'; k.onclick = goBack
      k.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Back'
      const ph = app.querySelector('.xph1'); if (ph) ph.insertBefore(k, ph.firstChild); else app.insertBefore(k, app.firstChild)
    }
  }
  // only one of the two shows: the top bar on a computer, the page itself on a phone (the phone's top bar has no room for it)
  const css = document.createElement('style')
  css.textContent = '@media (max-width:700px){#xback{display:none!important}}@media (min-width:701px){html body #app .xback2{display:none!important}}'
  document.head.appendChild(css)
  // the page is redrawn often: put the in-page Back back whenever it disappears
  const mo = new MutationObserver(() => { const app = document.getElementById('app'); if (app && !app.querySelector('.xback2')) { mo.disconnect(); try { btn() } catch (e) {} watch() } })
  function watch() { const app = document.getElementById('app'); if (app) mo.observe(app, { childList: true }) }
  setTimeout(() => { try { btn() } catch (e) {} watch() }, 300)
})()
