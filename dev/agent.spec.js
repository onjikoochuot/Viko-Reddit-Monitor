// Viko assistant tests with the pretend Supabase. No real AI, no real data.
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
let server, base
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    res.writeHead(200, { 'Content-Type': /\.js$/.test(p) ? 'text/javascript' : /\.json$/.test(p) ? 'application/json' : 'text/html' }); fs.createReadStream(p).pipe(res)
  })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port
})
test.afterAll(() => server && server.close())

async function open(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()) })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof me !== 'undefined' && me && ST.brands && ST.brands.length && window.VIKO, null, { timeout: 15000 })
  await page.evaluate(() => { BOT.msgs = []; VIKO.engines = null })
  return errors
}
const lastBot = (page) => page.evaluate(() => { const m = BOT.msgs.filter((x) => x.r === 'bot').pop(); return m ? m.t + ' || ' + (m.e || '') : '' })

test('small talk always gets a friendly answer', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => botAsk('hello, how are you doing today?'))
  expect(await lastBot(page)).toMatch(/doing well/i)
  await page.evaluate(() => botAsk('thanks'))
  expect(await lastBot(page)).toMatch(/welcome/i)
  expect(errors).toEqual([])
})

test('questions about the work are answered from the data without any AI', async ({ page }) => {
  await open(page)
  await page.evaluate(() => botAsk('how is Acme Tools doing in the last 30 days'))
  const a = await lastBot(page)
  expect(a).toContain('Acme Tools'); expect(a).toMatch(/1 post\(s\) and 1 comment\(s\)/); expect(a).toMatch(/planner/)
  await page.evaluate(() => botAsk('what is left to publish for Acme Tools'))
  expect(await lastBot(page)).toMatch(/↳ comment 2 of 2 under our post/)
  await page.evaluate(() => botAsk('where do I upload work done?'))
  expect(await lastBot(page)).toMatch(/Upload work done/)
})

test('report PDF is made in the chat and is a real PDF', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => botAsk('make a report for Acme Tools for the last 30 days'))
  await expect(page.locator('#bot_list a', { hasText: 'Download the PDF' })).toBeVisible({ timeout: 20000 })
  const head = await page.evaluate(async () => { const r = await fetch(VIKO.lastPdf.url); const b = new Uint8Array(await r.arrayBuffer()); return String.fromCharCode(...b.slice(0, 5)) + ' ' + b.length })
  expect(head).toMatch(/^%PDF-/)
  expect(await lastBot(page)).toMatch(/1 post\(s\), 1 comment\(s\); 2 live/)
  expect(errors).toEqual([])
})

test('changes need Confirm: Cancel changes nothing, Confirm adds the work', async ({ page }) => {
  await open(page)
  const args = { brand: 'Acme Tools', kind: 'post_with_comments', subreddit: 'r/tools', title: 'Which clamp?', body: 'Advice please', comments: ['First reply', 'Second reply'] }
  let run = page.evaluate((a) => VIKO.run('add_task', a), args)
  await expect(page.locator('#bot_list button', { hasText: 'Cancel' })).toBeVisible()
  expect(await lastBot(page)).toMatch(/about to add a new post with 2 comment\(s\) under it to Acme Tools in r\/tools/)
  await page.locator('#bot_list button', { hasText: 'Cancel' }).click()
  expect(await run).toMatchObject({ cancelled: true })
  expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.op === 'insert').length)).toBe(0)
  run = page.evaluate((a) => VIKO.run('add_task', a), args)
  await page.locator('#bot_list button', { hasText: 'Confirm' }).click()
  expect(await run).toMatchObject({ ok: true })
  const ins = await page.evaluate(() => MOCK_LOG.filter((x) => x.op === 'insert').map((x) => x.table + ':' + [].concat(x.payload).map((p) => p.kind).join(',')))
  expect(ins).toEqual(['tasks:post', 'pieces:post,comment,comment'])
})

test('members cannot do admin things through the assistant', async ({ page }) => {
  await open(page)
  const r = await page.evaluate(async () => { me.role = 'member'; ST.myperms = []; return [await VIKO.run('add_task', { brand: 'Acme Tools', kind: 'post', title: 'x' }), await VIKO.run('set_status', { ids: ['p1'], status: 'removed' })] })
  expect(r[0].error).toMatch(/not allowed/); expect(r[1].error).toMatch(/Only an admin/)
  expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.op).length)).toBe(0)
})

test('with a real AI key: tool calling loop works and shows the engine', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    let n = 0
    sb.functions.invoke = async (fn, { body }) => {
      if (body.op === 'engines') return { data: { ok: true, real: 'Claude', anyapi: true } }
      if (body.op === 'agent') { n++; if (n === 1) return { data: { ok: true, engine: 'Claude', text: '', calls: [{ id: 'c1', name: 'brand_stats', args: { brand: 'Acme Tools', when: 'all time' } }] } }
        const res = body.msgs[body.msgs.length - 1]; return { data: { ok: true, engine: 'Claude', text: 'Acme Tools has ' + JSON.parse(res.results[0].content).live + ' live.', calls: [] } } }
      return { data: { ok: false } }
    }
  })
  await page.evaluate(() => botAsk('give me an overview of acme'))
  expect(await lastBot(page)).toBe('Acme Tools has 2 live. || Claude')
  await expect(page.locator('.boteng').last()).toHaveText('Claude')
})
