// Make reports, in the browser with a pretend Supabase (dev/mock-supabase.js). Nothing touches the real database.
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
let server, base
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    const ext = path.extname(p), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' }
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

test('brand page report: fresh data, our post first with its comment under it, the job carries the link ids', async ({ page }) => {
  const errors = await open(page)
  // work added AFTER the page loaded (only in the database): must still be in the report
  await page.evaluate(() => { const n = Date.now(); MOCK_DB.pieces.push({ id: 'p9', task_id: 't2', brand_id: 'b1', kind: 'comment', url: 'https://www.reddit.com/r/tools/comments/abc123/best_saw/k99/', status: 'live', published_at: new Date(n - 3600e3).toISOString(), hist: [{ t: n - 3600e3, s: 'live' }], score: 5 }) })
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; draw(); window.confirm = () => true; RQ().preset = 'custom'; RQ().from = '2026-01-01'; RQ().to = ''; RQ().inc = 'all'; mkRepOpen('b1') })
  await page.waitForFunction(() => RQ().fresh && RQ().fresh.bid === 'b1')
  const rows = await page.evaluate(() => { const q = RQ(); q.rows = rqBrandRows(); return q.rows.map((r) => [r.kind, r.piece_id, !!r.own_post]) })
  expect(rows.map((r) => r[1]).sort()).toEqual(['p1', 'p2', 'p9'])
  expect(rows.find((r) => r[1] === 'p2')[2]).toBe(true) // our comment under our own post
  await page.evaluate(() => mkRepGo('b1'))
  const job = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'report_jobs' && x.op === 'insert').pop().payload)
  expect(job.brand_id).toBe('b1')
  expect(job.date_from).toMatch(/^\d{4}-\d{2}-01$/)
  expect(job.pairs.length).toBe(3)
  const c = job.pairs.find((p) => p.piece_id === 'p2')
  expect(c.kind).toBe('comment'); expect(c.own_post).toBe(true); expect(c.post_piece_id).toBe('p1')
  expect(job.pairs.find((p) => p.piece_id === 'p1').kind).toBe('post')
  await expect(page.locator('#jc')).toContainText('Report:')
  expect(errors).toEqual([])
})

for (const theme of ['light', 'dark']) {
  test(`Your reports: live progress, part-way copy, finish message (${theme})`, async ({ page }) => {
    const errors = await open(page, theme)
    await page.evaluate(() => {
      const t = new Date().toISOString()
      MOCK_DB.report_jobs.push({ id: 'j1', created_at: t, title: 'Acme report', brand_name: 'Acme Tools', status: 'running', total: 10, progress: 4, included: 3, skipped: [], stage: 'capturing', detail: 'Item 5 of 10: comment in r/tools', partial_path: 'j1/partial.pdf', source: 'brand' },
        { id: 'j2', created_at: t, title: 'Done report', brand_name: 'Acme Tools', status: 'done', total: 5, progress: 5, included: 4, file_path: 'j2/report.pdf', stats: { live: 3, deleted: 1, nPost: 1, nCom: 3, upvotes: 12, subs: 2, missing: 1 }, note: '3 live, 1 deleted included.', skipped: [{ comment: 'https://www.reddit.com/r/x/comments/a/comment/b/', reason: 'Not sure yet whether it is live' }], source: 'brand' })
      ST.tab = 'reports'; draw()
    })
    await page.waitForSelector('#rq_jobs .task')
    const txt = await page.locator('#rq_jobs').innerText()
    expect(txt).toContain('Capturing: Item 5 of 10')
    expect(txt).toContain('Download part-way copy')
    expect(txt).toContain('4 mentions · 3 live · 1 deleted · ▲ 12 upvotes · 1 post · 3 comments · 1 not included')
    // the watched report finishes: the card says so, with a download button
    await page.evaluate(() => { RQ().watch = 'j1'; rqWatch(); Object.assign(MOCK_DB.report_jobs[0], { status: 'done', file_path: 'j1/report.pdf', stats: { live: 9, deleted: 1, nPost: 2, nCom: 8, upvotes: 40, subs: 3, missing: 0 } }); return rqJobs() })
    await expect(page.locator('#jc')).toContainText('Report ready')
    await expect(page.locator('#jc')).toContainText('Download the PDF')
    expect(errors).toEqual([])
  })
}
