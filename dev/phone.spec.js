// Every main page on a phone screen, in the browser with a pretend Supabase (dev/mock-supabase.js). Nothing touches real data.
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
let server, base
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    const ext = path.extname(p), types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' }
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res)
  })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port
})
test.afterAll(() => server && server.close())
async function open(page, theme = 'light') {
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()) })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.addInitScript((t) => { try { localStorage.setItem('rm_theme', t) } catch (e) {} }, theme)
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof draw === 'function' && typeof me !== 'undefined' && me && ST.brands && ST.brands.length > 0, null, { timeout: 15000 })
  return errors
}

for (const theme of ['light', 'dark']) {
  test(`phone: every main page opens without errors and fits the screen (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors = await open(page, theme)
    const tabs = await page.evaluate(() => navTabs().map((t) => t[0]))
    expect(tabs).toContain('acc')
    const bad = []
    for (const t of tabs.concat(['brand-page'])) {
      await page.evaluate((t) => { if (t === 'brand-page') { ST.tab = 'brands'; ST.bid = 'b1' } else { ST.tab = t; ST.bid = null } draw() }, t)
      await page.waitForTimeout(400)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      if (over > 2) bad.push(t + ' is ' + over + 'px too wide')
    }
    expect(bad).toEqual([])
    expect(errors).toEqual([])
  })
}
