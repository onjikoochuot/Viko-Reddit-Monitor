// Pause brands and clients, in the browser with a pretend Supabase (dev/mock-supabase.js). Nothing touches real data.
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
const lastUpdate = (page, table) => page.evaluate((t) => MOCK_LOG.filter((x) => x.table === t && x.op === 'update').map((x) => x.payload), table)

for (const theme of ['light', 'dark']) {
  test(`pause a brand with a reason and date, see it on Paused, resume it (${theme})`, async ({ page }) => {
    const errors = await open(page, theme)
    await page.evaluate(async () => { MOCK_DB.brands[0].paused_at = null; await refresh(); ST.tab = 'brands'; ST.bid = 'b1'; draw(); pzOpen('b', 'b1') })
    await expect(page.locator('#pzdlg')).toContainText('Pause brand: Acme Tools')
    await page.selectOption('#pz_r', 'other'); await page.fill('#pz_o', 'Budget review'); await page.fill('#pz_d', '2026-12-20')
    await page.click('#pzdlg button.p')
    const up = (await lastUpdate(page, 'brands')).pop()
    expect(up.paused_reason).toBe('Budget review'); expect(up.resume_on).toBe('2026-12-20'); expect(up.paused_at).toBeTruthy(); expect(up.paused_with_client).toBe(false)
    // the database now says paused: it leaves the Brands page, its work leaves the numbers, and it is on Paused with a count
    await page.evaluate(() => { Object.assign(MOCK_DB.brands[0], { paused_at: new Date().toISOString(), paused_reason: 'Budget review', resume_on: '2026-12-20' }); return refresh() })
    expect(await page.evaluate(() => [ST.brands.length, ST.pausedB.length, ST.pieces.filter((p) => p.brand_id === 'b1').length])).toEqual([0, 1, 0])
    await expect(page.locator('#nv, nav, body').first()).toContainText('Paused (1)')
    await page.evaluate(() => { ST.tab = 'paused'; draw() })
    await expect(page.locator('#app')).toContainText('Budget review')
    await page.evaluate(() => { ST.pzOpen = { b1: true }; draw() })
    await expect(page.locator('#app')).toContainText('Read only while paused')
    await page.evaluate(() => pzResume('b', 'b1'))
    const r = (await lastUpdate(page, 'brands')).pop()
    expect(r).toEqual({ paused_at: null, paused_reason: null, resume_on: null, paused_with_client: false })
    expect(errors).toEqual([])
  })
}

test('pausing a client pauses its brands (after asking); resuming asks about the brands', async ({ page }) => {
  const errors = await open(page)
  const asked = []
  await page.evaluate(() => { MOCK_DB.clients.push({ id: 'c1', name: 'Big Client', token: 'tk', paused_at: null }); MOCK_DB.brands[0].client_id = 'c1'; MOCK_DB.brands[0].paused_at = null; return refresh() })
  page.on('dialog', (d) => { asked.push(d.message()); d.accept() })
  await page.evaluate(() => { ST.tab = 'clients'; draw(); pzOpen('c', 'c1') })
  await page.click('#pzdlg button.p')
  expect(asked[0]).toContain('Pause Big Client and all 1 of its brands')
  const ups = await lastUpdate(page, 'brands')
  expect(ups.pop().paused_with_client).toBe(true)
  await page.evaluate(() => { const t = new Date().toISOString(); Object.assign(MOCK_DB.clients[0], { paused_at: t, paused_reason: 'Paused by client' }); Object.assign(MOCK_DB.brands[0], { paused_at: t, paused_with_client: true }); return refresh() })
  await page.evaluate(() => { ST.tab = 'clients'; draw() })
  await expect(page.locator('#app')).toContainText('1 paused client is under')
  await page.evaluate(() => pzResume('c', 'c1'))
  expect(asked[1]).toContain('Resume all 1 of its paused brands too')
  expect((await lastUpdate(page, 'brands')).pop().paused_at).toBe(null)
  expect(errors).toEqual([])
})

test('the client page says politely that work is paused, and never shows zero tiles', async ({ page }) => {
  const errors = await open(page)
  const html = await page.evaluate(() => { PT.d = { client: 'Big Client', paused: true, resume_on: '2026-12-20', brands: [{ id: 'b1', name: 'Acme', live: 3, pending: 0, todo: 0, removed: 0, paused: true }] }; pHome(); return document.getElementById('app').innerHTML })
  expect(html).toContain('Work is paused'); expect(html).toContain('20 Dec 2026'.slice(0, 2))
  expect(html).toContain('3</b>mentions'); expect(html).not.toMatch(/<b>0<\/b>/); expect(html).not.toContain('0 pending')
  expect(errors).toEqual([])
})

test('each brand on the Brands page has a Pause button; Make reports has Past 7 days, Past 14 days and All time', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(async () => { MOCK_DB.brands[0].paused_at = null; await refresh(); ST.tab = 'brands'; ST.bid = null; draw() })
  await expect(page.locator('.card button:has-text("Pause")').first()).toBeVisible()
  await page.locator('.card button:has-text("Pause")').first().click()
  await expect(page.locator('#pzdlg')).toContainText('Pause brand: Acme Tools')
  await page.evaluate(() => { pzClose(); ST.tab = 'reports'; draw() })
  for (const t of ['Past 7 days', 'Past 14 days', 'All time']) await expect(page.locator('#rq_main')).toContainText(t)
  const r = await page.evaluate(async () => { await rrGet(); const q = RQ(); q.preset = 'all'; const a = rqRange(); q.preset = 'd7'; return [a[0], rqRange()[0] < rqRange()[1]] })
  expect(r).toEqual(['', true])
  expect(errors).toEqual([])
})
