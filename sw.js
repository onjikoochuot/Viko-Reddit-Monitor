/* Viko Reddit Monitor service worker.
   - The page itself always comes from the internet first, so everyone sees the newest version; if there is no
     internet, a friendly offline screen is shown.
   - The app's own files and libraries are kept for speed and refreshed in the background.
   - Supabase (logins and all data) is never stored here: data is always fresh and the website and the app share
     the same login. */
const VER = 'rm-2026-12-06-polish1'
const SHELL = ['./offline.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon.svg']
const STATIC_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VER).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null)))))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting() })

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (/supabase\.(co|in)$/.test(url.hostname) || url.pathname.includes('/functions/v1/') || url.pathname.includes('/rest/v1/') || url.pathname.includes('/auth/v1/')) return // never stored
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).catch(() => fetch(req)).catch(() => caches.match('./offline.html', { ignoreSearch: true }))) // always ask the server, never the browser's 10-minute copy
    return
  }
  const same = url.origin === self.location.origin
  if (!same && !STATIC_HOSTS.includes(url.hostname)) return
  if (same && /\.html?$/.test(url.pathname)) return // pages always fresh
  // stale-while-revalidate: answer from the store at once, refresh it in the background
  e.respondWith(caches.open(VER).then(async (c) => {
    const hit = await c.match(req)
    const net = fetch(req).then((r) => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()).catch(() => {}); return r }).catch(() => hit)
    return hit || net
  }))
})

// a tap on a problem notification opens (or focuses) the app on the bell
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ('focus' in w) return w.focus()
    return self.clients.openWindow('./?bell=1')
  }))
})
