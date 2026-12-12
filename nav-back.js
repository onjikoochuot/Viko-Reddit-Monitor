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
  try { const s0 = S(); if (s0 && !token()) { last = snap(s0); history.replaceState(Object.assign({}, history.state || {}, { rm: last }), '') } } catch (e) {}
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
          history.pushState({ rm: now }, ''); depth++; last = now
        } else last = Object.assign(last, { y: window.scrollY })
        btn()
      }
    } catch (e) {}
    return r
  }
  addEventListener('popstate', (e) => {
    const st = e.state && e.state.rm, s = S(); if (!st || !s || token()) return
    restoring = true
    try { s.tab = st.tab; s.bid = st.bid; s.panel = st.panel; s.asUser = st.asUser; depth = Math.max(0, depth - 1); window.draw(); last = snap(s); setTimeout(() => window.scrollTo(0, st.y || 0), 30) } finally { restoring = false }
    btn()
  })
  addEventListener('keydown', (e) => { if (e.altKey && e.key === 'ArrowLeft' && depth > 0) { e.preventDefault(); history.back() } })
  function btn() {
    const h = document.querySelector('header'); if (!h) return
    let b = document.getElementById('xback')
    if (!b) {
      b = document.createElement('button'); b.id = 'xback'; b.type = 'button'; b.title = 'Back (Alt+Left)'; b.setAttribute('aria-label', 'Back')
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg><span>Back</span>'
      b.onclick = () => history.back()
      const logo = h.querySelector('.logo'); h.insertBefore(b, logo || h.firstChild)
    }
    b.hidden = depth <= 0
  }
})()
