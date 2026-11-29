/* Look and feel polish that keeps the current identity (dark top bar, side menu, orange buttons, light and dark mode).
   - Phones: a bottom bar with the main pages, and a tidy top bar (Sign out and Change password move into the menu).
   - Clear keyboard focus, bigger tap targets on phones, calmer motion when the device asks for it.
   - Tables, cards and forms: more breathing room and easier reading; a loading placeholder instead of a blank page. */
(function () {
  'use strict'
  const css = document.createElement('style')
  css.id = 'ui-polish'
  css.textContent = `
/* keyboard focus everywhere, in both modes */
:where(button,a,input,select,textarea,summary,[tabindex]):focus-visible{outline:3px solid var(--accent,#FF5A1F);outline-offset:2px;border-radius:8px}
/* calmer motion */
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}}
/* tables: readable rows, sticky heading, numbers aligned */
table.et{border-collapse:separate;border-spacing:0;width:100%}
table.et th{position:sticky;top:0;z-index:1;background:var(--bg);text-align:left;font-size:12px;letter-spacing:.02em;text-transform:uppercase;color:var(--mu);padding:9px 10px;border-bottom:1px solid var(--ln)}
table.et td{padding:9px 10px;border-bottom:1px solid var(--ln);vertical-align:top}
table.et tr:hover td{background:color-mix(in srgb,var(--accent,#FF5A1F) 5%,transparent)}
table.et td:has(> b:only-child),table.et td.n{font-variant-numeric:tabular-nums}
.scrollx{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:10px}
/* forms */
input:not([type=checkbox]):not([type=radio]):not([type=file]),select,textarea{min-height:38px}
textarea{line-height:1.5}
label > .s{display:inline-block;margin-bottom:3px}
/* loading placeholder while the data arrives */
#app:empty{min-height:60vh;background:
 linear-gradient(var(--ln) 0 0) 24px 28px/42% 22px no-repeat,
 linear-gradient(var(--ln) 0 0) 24px 72px/28% 14px no-repeat,
 linear-gradient(var(--ln) 0 0) 24px 120px/calc(100% - 48px) 88px no-repeat,
 linear-gradient(var(--ln) 0 0) 24px 224px/calc(100% - 48px) 88px no-repeat,
 linear-gradient(var(--ln) 0 0) 24px 328px/calc(100% - 48px) 88px no-repeat;opacity:.55}
@media (prefers-reduced-motion:no-preference){#app:empty{animation:uiPulse 1.4s ease-in-out infinite}}
@keyframes uiPulse{50%{opacity:.25}}
@keyframes uiSheet{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}
#nv .pwa-inst{color:var(--ui-navc,inherit)}
/* empty lists say so kindly */
.ui-empty{padding:28px 16px;text-align:center;color:var(--mu);border:1px dashed var(--ln);border-radius:14px;margin:12px 0}
/* phone layout */
#ui-bb{display:none}
.ui-navx{display:none}
@media (max-width:700px){
 header #cpw,header #so,header #who{display:none!important}
 .ui-navx{display:flex;width:100%;margin-top:6px}
 #ui-bb{display:flex!important;flex-direction:row!important;position:fixed!important;top:auto!important;height:auto!important;width:auto!important;left:0;right:0;bottom:0;z-index:950;background:var(--ui-hdr,#0E2A2E);padding:6px 4px calc(6px + env(safe-area-inset-bottom));box-shadow:0 -6px 20px rgba(0,0,0,.18)}
 #ui-bb button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;background:transparent;border:0;color:rgba(255,255,255,.72);font:inherit;font-size:11px;font-weight:600;padding:6px 2px;min-height:48px;border-radius:10px;box-shadow:none}
 #ui-bb button svg{width:22px;height:22px}
 #ui-bb button::before,#ui-bb button::after{content:none!important;display:none!important}
 #ui-bb button[aria-current=page]{color:#fff;background:rgba(255,255,255,.08)}
 #ui-bb button[aria-current=page] svg{color:var(--accent,#FF5A1F)}
 body.ui-hasbb{padding-bottom:calc(72px + env(safe-area-inset-bottom))}
 body.ui-hasbb:not(.ui-menu) #nv{display:none!important}
 body.ui-hasbb.ui-menu #nv{display:flex!important;flex-wrap:wrap;gap:4px;position:fixed!important;left:0;right:0;top:auto!important;bottom:calc(62px + env(safe-area-inset-bottom));max-height:72vh;overflow:auto;z-index:949;background:var(--ui-hdr,#0E2A2E);padding:14px 12px 16px;border-radius:18px 18px 0 0;box-shadow:0 -12px 30px rgba(0,0,0,.3)}
 body.ui-hasbb.ui-menu::after{content:"";position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:948}
 @media (prefers-reduced-motion:no-preference){body.ui-hasbb.ui-menu #nv{animation:uiSheet .2s ease-out}}
 #ui-bb button[data-more][aria-expanded=true]{color:#fff;background:rgba(255,255,255,.08)}
 body.ui-hasbb #botfab{bottom:calc(80px + env(safe-area-inset-bottom))}
 body.ui-hasbb #pwa-upd{bottom:calc(84px + env(safe-area-inset-bottom))}
 button,.btn{min-height:40px}
 button.sm,.btn.sm{min-height:36px}
 main#app{padding-left:16px;padding-right:16px}
}`
  document.head.appendChild(css)

  const FALLBACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>'
  const MORE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>'
  const PICK = [['overview', 'Home'], ['brands', 'Brands'], ['find', 'Reddit work'], ['messages', 'Messages']]
  const SV = (p) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'
  const ICONS = {
    overview: SV('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
    brands: SV('<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.3"/>'),
    find: SV('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    messages: SV('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'),
  }
  function iconOf(tab) { return ICONS[tab] || FALLBACK }
  function bottomBar() {
    const on = typeof me !== 'undefined' && me && typeof ST !== 'undefined' && !ST.tok && typeof isStaffU === 'function' && isStaffU()
    let bb = document.getElementById('ui-bb')
    if (!on) { if (bb) bb.remove(); document.body.classList.remove('ui-hasbb'); return }
    const allowed = new Set((typeof navTabs === 'function' ? navTabs() : []).map((x) => x[0]))
    const tabs = PICK.filter(([k]) => allowed.has(k)).slice(0, 4)
    if (!bb) { bb = document.createElement('div'); bb.id = 'ui-bb'; bb.setAttribute('role', 'navigation'); bb.setAttribute('aria-label', 'Main pages'); document.body.appendChild(bb) }
    const h = document.querySelector('header'); if (h) document.documentElement.style.setProperty('--ui-hdr', getComputedStyle(h).backgroundColor)
    bb.innerHTML = tabs.map(([k, l]) => '<button type="button" data-tab="' + k + '"' + (ST.tab === k ? ' aria-current="page"' : '') + '>' + iconOf(k) + '<span>' + l + '</span></button>').join('') + '<button type="button" data-more="1" aria-label="More pages and options">' + MORE + '<span>More</span></button>'
    bb.querySelectorAll('button[data-tab]').forEach((b) => { b.onclick = () => { const k = b.dataset.tab; ST.tab = k; ST.bid = null; ST.asUser = null; if (k === 'find' && typeof rwHome === 'function') rwHome(); draw(); scrollTo(0, 0) } })
    const more = bb.querySelector('[data-more]'), open = document.body.classList.contains('ui-menu')
    more.setAttribute('aria-expanded', open ? 'true' : 'false'); more.setAttribute('aria-controls', 'nv')
    more.onclick = () => { const on = !document.body.classList.contains('ui-menu'); document.body.classList.toggle('ui-menu', on); more.setAttribute('aria-expanded', on ? 'true' : 'false'); if (on) { const f = document.querySelector('#nv button'); if (f) f.focus() } }
    document.body.classList.add('ui-hasbb')
  }
  // on phones the side menu also carries Change password and Sign out
  function menuExtras() {
    const nv = document.getElementById('nv'); if (!nv || typeof me === 'undefined' || !me) return
    if (document.getElementById('ui-navx')) return
    const d = document.createElement('div'); d.id = 'ui-navx'; d.className = 'ui-navx'; d.style.gap = '8px'
    d.innerHTML = '<button type="button" onclick="pwChange()">Change password</button><button type="button" onclick="signOut()">Sign out</button>'
    nv.appendChild(d)
  }
  // the colour of the menu's own buttons, so extra menu items match it in both modes and on every screen size
  function navColour() { const nv = document.getElementById('nv'), b = nv && nv.querySelector('button:not(.pwa-inst)'); if (b) nv.style.setProperty('--ui-navc', getComputedStyle(b).color) }
  if (typeof window.draw === 'function') { const d0 = window.draw; window.draw = function () { document.body.classList.remove('ui-menu'); const r = d0.apply(this, arguments); try { bottomBar(); menuExtras(); navColour() } catch (e) {} return r } }
  // close the phone menu by tapping outside it or pressing Escape
  addEventListener('click', (e) => { if (document.body.classList.contains('ui-menu') && !e.target.closest('#nv,#ui-bb')) { document.body.classList.remove('ui-menu'); bottomBar() } })
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('ui-menu')) { document.body.classList.remove('ui-menu'); bottomBar(); const m = document.querySelector('#ui-bb [data-more]'); if (m) m.focus() } })
  addEventListener('resize', () => { try { bottomBar() } catch (e) {} })
})()
