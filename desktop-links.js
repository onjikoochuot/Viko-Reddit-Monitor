/* Desktop app (Windows): links to other sites open in the default browser.
   Inside the app window (WebView2) a link that opens a new window may do nothing, so a click on an
   outside link is sent as a normal navigation, which the app hands to the default browser and stays put. */
(function () {
  const inApp = !!(window.chrome && window.chrome.webview) || /RedditMonitorDesktop/i.test(navigator.userAgent)
  if (!inApp) return
  const own = (u) => { try { const h = new URL(u, location.href).host; return h === location.host || /\.supabase\.co$/.test(h) } catch (e) { return true } }
  const outside = (u) => { try { const x = new URL(u, location.href); return /^https?:$/.test(x.protocol) && !own(x.href) } catch (e) { return false } }
  const go = (u) => { try { location.assign(new URL(u, location.href).href) } catch (e) {} }
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button > 1) return
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!a || a.hasAttribute('download') || !outside(a.href)) return
    e.preventDefault(); go(a.href)
  }, true)
  // middle click too
  document.addEventListener('auxclick', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (a && e.button === 1 && outside(a.href)) { e.preventDefault(); go(a.href) }
  }, true)
  const wo = window.open
  window.open = function (u, n, f) { if (u && outside(String(u))) { go(String(u)); return null } return wo.apply(window, arguments) }
})()
