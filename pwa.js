/* Installable app: service worker, "Install app" button, "New version ready" message, optional problem alerts.
   The website keeps working exactly as before in a normal browser tab. */
(function () {
  'use strict'
  const W = (window.RMPWA = { prompt: null, reg: null })
  const standalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const brave = !!navigator.brave

  /* ---- styles (use the site's own colours, light and dark) ---- */
  const css = document.createElement('style')
  css.textContent = '.pwa-inst{display:flex;align-items:center;gap:10px;width:100%;margin-top:10px;padding:9px 12px;border-radius:10px;border:1px dashed var(--ln);background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer;text-align:left}' +
    '.pwa-inst:hover{border-style:solid}.pwa-inst svg{width:18px;height:18px;flex:0 0 auto}' +
    '#pwa-upd{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9999;background:var(--ink,#0E2A2E);color:#fff;padding:10px 12px 10px 16px;border-radius:12px;display:flex;gap:12px;align-items:center;box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:calc(100vw - 32px)}' +
    '#pwa-upd button{background:#E8541F;color:#fff;border:0;border-radius:8px;padding:8px 14px;font:inherit;font-weight:700;cursor:pointer}' +
    '@media (prefers-reduced-motion:no-preference){#pwa-upd{animation:pwaUp .25s ease-out}}@keyframes pwaUp{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}'
  document.head.appendChild(css)

  /* ---- install button in the side menu ---- */
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>'
  function installHow() {
    if (W.prompt) return 'prompt'
    if (standalone()) return ''
    if (ios) return 'ios'
    if (brave) return 'brave'
    return ''
  }
  function ensureBtn() {
    const nv = document.getElementById('nv'); if (!nv) return
    // problem alerts on this device (staff only, where the browser can show them)
    let n = document.getElementById('pwa-ntf')
    const canN = 'Notification' in window && typeof isStaffU === 'function' && typeof me !== 'undefined' && me && isStaffU()
    if (!canN) { if (n) n.remove() } else {
      if (!n) { n = document.createElement('button'); n.id = 'pwa-ntf'; n.type = 'button'; n.className = 'pwa-inst'; n.onclick = async () => { await W.toggleNotify(); ensureBtn() }; nv.appendChild(n) }
      n.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span>' + (W.notifyOn() ? 'Problem alerts: on' : 'Alert me of problems') + '</span>'
      n.setAttribute('aria-pressed', W.notifyOn() ? 'true' : 'false')
    }
    let b = document.getElementById('pwa-inst'); const how = installHow()
    if (!how) { if (b) b.remove(); return }
    if (!b) { b = document.createElement('button'); b.id = 'pwa-inst'; b.type = 'button'; b.className = 'pwa-inst'; b.onclick = install; nv.appendChild(b) }
    b.innerHTML = ICON + '<span>' + (how === 'ios' ? 'Install on iPhone' : 'Install app') + '</span>'
    b.title = how === 'ios' ? 'Add Reddit Monitor to your Home Screen' : 'Install Reddit Monitor as an app on this device'
  }
  async function install() {
    const how = installHow()
    if (how === 'prompt') { const p = W.prompt; W.prompt = null; p.prompt(); try { await p.userChoice } catch (e) {} ensureBtn(); return }
    if (how === 'ios') return alert('Install on iPhone or iPad:\n\n1. Open this site in Safari.\n2. Tap the Share button (the square with an arrow).\n3. Tap "Add to Home Screen", then "Add".\n\nThe app opens from your Home Screen with the same login.')
    if (how === 'brave') return alert('Install in Brave:\n\n1. Click the Brave menu (three lines, top right).\n2. Choose "Install Reddit Monitor" (or "Save and share" → "Install page as app").\n\nIf you do not see it, open the site in Chrome or Edge and click Install app there.')
  }
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); W.prompt = e; ensureBtn() })
  addEventListener('appinstalled', () => { W.prompt = null; ensureBtn(); try { toast('Reddit Monitor is installed. Open it from your Start menu or Home Screen.') } catch (e) {} })
  // the side menu is redrawn by the app: put the button back each time
  if (typeof window.draw === 'function') { const d0 = window.draw; window.draw = function () { const r = d0.apply(this, arguments); try { ensureBtn() } catch (e) {} return r } }
  if (document.readyState !== 'loading') ensureBtn(); else addEventListener('DOMContentLoaded', ensureBtn)

  /* ---- service worker and the update message ---- */
  function showUpdate(worker) {
    if (document.getElementById('pwa-upd')) return
    const d = document.createElement('div'); d.id = 'pwa-upd'; d.setAttribute('role', 'status')
    d.innerHTML = '<span>New version ready.</span><button type="button">Refresh</button>'
    d.querySelector('button').onclick = () => { W.wantReload = true; d.querySelector('button').textContent = 'Updating...'; worker.postMessage('skip') }
    document.body.appendChild(d)
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    let reloading = false
    // reload only after the person pressed Refresh (never on the first visit, when the app is simply set up)
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading || !W.wantReload) return; reloading = true; location.reload() })
    addEventListener('load', async () => {
      try {
        const reg = (W.reg = await navigator.serviceWorker.register('sw.js', { scope: './' }))
        const watch = (w) => w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w) })
        if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting)
        reg.addEventListener('updatefound', () => watch(reg.installing))
        setInterval(() => reg.update().catch(() => {}), 30 * 60e3)
        addEventListener('focus', () => reg.update().catch(() => {}))
      } catch (e) { /* the website works the same without it */ }
    })
  }

  /* ---- links from the app icon menu: ?tab=brands, ?tab=reports, ?bell=1 ---- */
  const qs = new URLSearchParams(location.search)
  if (qs.get('tab') || qs.get('bell')) {
    const go = () => {
      if (typeof me === 'undefined' || !me || typeof ST === 'undefined') return setTimeout(go, 400)
      const t = qs.get('tab'), ok = !!t && /^[a-z]+$/.test(t) && (typeof tabOk !== 'function' || tabOk(t)); if (ok) { ST.tab = t; draw() }
      if (qs.get('bell') && typeof bellOpen === 'function') try { bellOpen(true) } catch (e) {}
      history.replaceState(null, '', location.pathname)
    }
    setTimeout(go, 600)
  }

  /* ---- optional: a system notification for new problems on the bell (free; works while the app or a tab is open) ---- */
  const NK = 'rm_pwa_notified'
  W.notifyOn = () => { try { return localStorage.getItem('rm_pwa_notify') === '1' && Notification.permission === 'granted' } catch (e) { return false } }
  W.toggleNotify = async () => {
    if (!('Notification' in window)) return alert('This browser cannot show notifications.')
    if (W.notifyOn()) { localStorage.setItem('rm_pwa_notify', '0'); return toast('Problem alerts on this device are off.') }
    const p = await Notification.requestPermission()
    if (p === 'granted') { localStorage.setItem('rm_pwa_notify', '1'); toast('You will get an alert on this device when the bell shows a new problem.') }
    else alert('Notifications are blocked for this site. Allow them in the browser\'s site settings, then try again.')
  }
  if (typeof window.bellLoad === 'function') {
    const b0 = window.bellLoad
    window.bellLoad = async function () {
      const r = await b0.apply(this, arguments)
      try {
        if (!W.notifyOn() || typeof BELLS === 'undefined') return r
        let seen = {}; try { seen = JSON.parse(localStorage.getItem(NK) || '{}') } catch (e) {}
        const fresh = (BELLS.rows || []).filter((a) => a && !a.fixed_at && !a.resolved_at && a.level !== 'info' && !seen[a.key + '|' + (a.updated_at || a.created_at || '')])
        for (const a of fresh.slice(0, 3)) {
          seen[a.key + '|' + (a.updated_at || a.created_at || '')] = Date.now()
          const reg = W.reg || (await navigator.serviceWorker.getRegistration())
          const opt = { body: String(a.detail || '').slice(0, 180), icon: 'icons/icon-192.png', badge: 'icons/icon-96.png', tag: 'rm-' + a.key }
          if (reg && reg.showNotification) reg.showNotification(String(a.title || 'Reddit Monitor problem'), opt); else new Notification(String(a.title || 'Reddit Monitor problem'), opt)
        }
        localStorage.setItem(NK, JSON.stringify(seen))
      } catch (e) {}
      return r
    }
  }
})()
