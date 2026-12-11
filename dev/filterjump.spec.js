// Clicking a filter (Live, Drafts…) must not throw the page around
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..'); let server, base
test.beforeAll(async () => { server = http.createServer((req, res) => { const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html')); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end() } res.writeHead(200, { 'Content-Type': p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(p).pipe(res) }); await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port })
test.afterAll(() => server && server.close())
for (const w of [1280, 390]) test('filters keep the page still (' + w + ')', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 } }), page = await ctx.newPage()
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof draw === 'function' && me && ST.brands && ST.brands.length > 0, null, { timeout: 15000 })
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = ST.brands[0].id; draw() })
  const chips = page.locator('[onclick*="keepY"]:not([onclick*="kfGo"])'), btn = chips.first()
  await expect(btn).toBeVisible({ timeout: 10000 })
  await btn.scrollIntoViewIfNeeded()
  const y0 = await page.evaluate(() => scrollY)
  for (let i = 0; i < 3; i++) { await chips.nth(i % 3).click(); await page.waitForTimeout(500) }
  const y1 = await page.evaluate(() => scrollY)
  expect(Math.abs(y1 - y0)).toBeLessThan(120)
  await ctx.close()
})
