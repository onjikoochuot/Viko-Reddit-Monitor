// Installable app checks (local server, pretend Supabase).
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' }
let server, base
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res)
  })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port
})
test.afterAll(() => server && server.close())
async function open(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof me !== 'undefined' && me && window.RMPWA, null, { timeout: 15000 })
  return errors
}

test('manifest and every icon load', async ({ request }) => {
  const r = await request.get(base + '/manifest.webmanifest'); expect(r.ok()).toBe(true)
  const m = await r.json(); expect(m.name).toBe('Viko Reddit Monitor'); expect(m.display).toBe('standalone'); expect(m.theme_color).toBe('#0E2A2E')
  for (const i of m.icons) expect((await request.get(base + '/' + i.src)).ok(), i.src).toBe(true)
  expect(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true)
})

test('service worker starts; when the internet is gone the friendly offline screen shows', async ({ page }) => {
  // its own server, switched off half way (the browser's "offline" switch does not reach service workers)
  const socks = new Set()
  const srv = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', Connection: 'close' }); fs.createReadStream(p).pipe(res)
  })
  srv.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)) })
  await new Promise((r) => srv.listen(0, r)); const b2 = 'http://127.0.0.1:' + srv.address().port
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.goto(b2 + '/index.html')
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 })
  await new Promise((r) => { srv.close(r); socks.forEach((s) => s.destroy()) })
  await page.goto(b2 + '/index.html').catch(() => {})
  await expect(page.locator('h1')).toHaveText('You are offline')
})

test('Install app button appears when the browser offers it, and runs the browser prompt', async ({ page }) => {
  await open(page)
  await expect(page.locator('#pwa-inst')).toHaveCount(0)
  await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.__prompted = true }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); dispatchEvent(e) })
  await expect(page.locator('#pwa-inst')).toContainText('Install app')
  await page.evaluate(() => draw()) // the menu is redrawn: the button must come back
  await expect(page.locator('#pwa-inst')).toHaveCount(1)
  await page.locator('#pwa-inst').click()
  expect(await page.evaluate(() => window.__prompted)).toBe(true)
  await expect(page.locator('#pwa-inst')).toHaveCount(0)
})

test('the website still works in a normal tab (brand page draws, no errors)', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; draw() })
  await expect(page.getByText('Acme Tools').first()).toBeVisible()
  await expect(page.locator('#pwa-ntf')).toContainText('Alert me of problems')
  expect(errors).toEqual([])
})
