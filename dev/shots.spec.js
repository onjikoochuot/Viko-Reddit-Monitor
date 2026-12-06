// screenshots of the main views (not a test; run on demand): npx playwright test shots.spec.js
const { test } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(__dirname, 'shots')
let server, base
test.skip(!process.env.SHOTS, 'screenshots only when SHOTS=folder is set')
test.beforeAll(async () => {
  server = http.createServer((req, res) => { const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html')); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') } const t = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }; res.writeHead(200, { 'Content-Type': t[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res) })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port; fs.mkdirSync(OUT, { recursive: true })
})
test.afterAll(() => server && server.close())
for (const theme of ['light', 'dark']) for (const w of [1366, 390]) test(`shots ${theme} ${w}`, async ({ page }) => {
  test.setTimeout(120000)
  await page.setViewportSize({ width: w, height: w > 500 ? 860 : 844 })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr|fonts\.)/, (r) => r.abort())
  await page.addInitScript((t) => { try { localStorage.setItem('rm_theme', t) } catch (e) {} }, theme)
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof draw === 'function' && typeof me !== 'undefined' && me && ST.brands && ST.brands.length > 0, null, { timeout: 15000 })
  const tabs = await page.evaluate(() => (typeof navTabs === 'function' ? navTabs() : []).map((t) => t[0] || t.k || t).filter((x) => typeof x === 'string'))
  const want = (process.env.TABS || 'brands,acc,overview,reddit,team').split(',')
  for (const k of [...new Set(['brands', ...want])]) {
    await page.evaluate((k) => { ST.tab = k; ST.bid = null; draw() }, k); await page.waitForTimeout(700)
    await page.screenshot({ path: path.join(OUT, `${theme}-${w}-${k}.png`), fullPage: false })
  }
  const bid = await page.evaluate(() => ST.brands[0] && ST.brands[0].id)
  if (bid) { await page.evaluate((b) => { ST.tab = 'brands'; ST.bid = b; draw() }, bid); await page.waitForTimeout(700); await page.screenshot({ path: path.join(OUT, `${theme}-${w}-brand.png`) }) }
  fs.writeFileSync(path.join(OUT, 'tabs.txt'), JSON.stringify(tabs))
})
for (const theme of ['light', 'dark']) for (const w of [1366, 390]) test(`client shots ${theme} ${w}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 1100 })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr|fonts\.)/, (r) => r.abort())
  await page.addInitScript((t) => { try { localStorage.setItem('rm_theme', t) } catch (e) {} const d = (n) => new Date(Date.now() - n * 36e5).toISOString()
    window.MOCK_RPC = { client_report: { brand: 'Acme Tools', items: [1, 5, 9, 30, 50].map((h, i) => ({ kind: i % 2 ? 'comment' : 'post', at: d(h), url: 'https://www.reddit.com/r/tools/comments/a' + i + '/x/' + (i % 2 ? 'c' + i + '/' : ''), post_url: 'https://www.reddit.com/r/tools/comments/a' + i + '/x/', score: 3 + i, replies: i })) },
      client_targets: { period: 'week', posts: 3, comments: 4, cpp_min: 0, cpp_max: 0, replies: 0, days: [0, 1, 2, 3, 4, 5, 6] } } }, theme)
  await page.goto(base + '/index.html#client=tok')
  await page.waitForSelector('#acc_cw', { timeout: 15000 }); await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, `client-${theme}-${w}.png`), fullPage: true })
})
