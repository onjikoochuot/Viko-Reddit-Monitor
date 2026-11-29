// Local browser tests with a pretend Supabase (dev/mock-supabase.js). Nothing touches the real database.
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

async function open(page, theme) {
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()) })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort()) // nothing leaves the computer except the two library downloads
  await page.addInitScript((t) => { try { localStorage.setItem('rm_theme', t) } catch (e) {} }, theme)
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof draw === 'function' && typeof me !== 'undefined' && me && typeof ST !== 'undefined' && ST.brands && ST.brands.length > 0, null, { timeout: 15000 }).catch(() => {})
  return errors
}

for (const size of [{ name: 'desktop', width: 1366, height: 860 }, { name: 'phone', width: 390, height: 844 }]) {
  for (const theme of ['light', 'dark']) {
    test(`post with comments is grouped (${size.name}, ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height })
      const errors = await open(page, theme)
      const booted = await page.evaluate(() => !!(typeof me !== 'undefined' && me && ST.brands && ST.brands.length))
      expect(booted, 'the app started with the pretend data').toBe(true)
      await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; ST.tf = 'all'; draw() })
      await page.waitForTimeout(300)
      const html = await page.content()
      expect(html).toContain('post + 2 comments under it')
      expect(html).toContain('Comment 1 of 2 under this post')
      const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      expect(noScroll, 'no sideways scrolling').toBe(true)
      await page.locator('.task').first().screenshot({ path: `test-results/grouped-${size.name}-${theme}.png` })
      expect(errors, errors.join('\n')).toEqual([])
    })
  }
}

test('link safety: harmful links are made harmless', async ({ page }) => {
  await open(page, 'light')
  const r = await page.evaluate(() => [hrefOk('javascript:alert(1)//reddit.com/r/x'), hrefOk('https://www.reddit.com/r/x/'), hrefOk('data:text/html,<b>'), hrefOk('/rel'), esc("it's")])
  expect(r).toEqual(['#', 'https://www.reddit.com/r/x/', '#', '/rel', 'it&#39;s'])
})

test('draft with several comments: edit, push and download keep them all', async ({ page }) => {
  await open(page, 'light')
  const out = await page.evaluate(() => {
    const d = { id: 'd1', kind: 'post', first_comment: 'old one' }
    const a = gwComs(d); gwComPut(d, ['first', '', 'third'])
    return { a, b: gwComs(d), fc: d.first_comment, txt: gwComTxt(d) }
  })
  expect(out.a).toEqual(['old one'])
  expect(out.b).toEqual(['first', '', 'third'])
  expect(out.fc).toBe('first')
  expect(out.txt).toContain('COMMENT 2 UNDER YOUR POST:\nthird')
})

for (const theme of ['light', 'dark']) {
  test(`phone layout: bottom bar, tidy top bar (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors = await open(page, theme)
    await page.evaluate(() => { ST.tab = 'overview'; draw() })
    await expect(page.locator('#ui-bb button')).toHaveCount(5)
    await expect(page.locator('header #cpw')).toBeHidden()
    await page.locator('#ui-bb button[data-tab="brands"]').click()
    expect(await page.evaluate(() => ST.tab)).toBe('brands')
    await expect(page.locator('#ui-bb button[data-tab="brands"]')).toHaveAttribute('aria-current', 'page')
    const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
    expect(noScroll).toBe(true)
    await page.screenshot({ path: `test-results/phone-${theme}.png` })
    await expect(page.locator('#nv')).toBeHidden()
    await page.locator('#ui-bb [data-more]').click()
    await expect(page.locator('#nv')).toBeVisible()
    await page.screenshot({ path: `test-results/phone-menu-${theme}.png` })
    await page.keyboard.press('Escape')
    await expect(page.locator('#nv')).toBeHidden()
    expect(errors, errors.join('\n')).toEqual([])
  })
}

test('Add work: a double click saves once; if saving the text fails, no empty task is left', async ({ page }) => {
  const errors = await open(page, 'light')
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; ST.panel = 'add'; draw() })
  await page.fill('#pt', 'A new post title')
  await page.evaluate(() => { MOCK_LOG.length = 0; addTask(); addTask() }) // two clicks at once
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.op === 'insert' && x.table === 'tasks').length)).toBe(1)
  page.once('dialog', (d) => d.accept())
  await page.evaluate(() => { ST.panel = 'add'; draw() }); await page.fill('#pt', 'Another title')
  await page.evaluate(() => { MOCK_LOG.length = 0; window.MOCK_FAIL = 'pieces' })
  await page.evaluate(() => addTask())
  await page.waitForTimeout(500)
  const log = await page.evaluate(() => MOCK_LOG.map((x) => x.op + ':' + x.table))
  expect(log).toEqual(['insert:tasks', 'insert:pieces', 'delete:tasks']) // the text save fails, so the new empty task is removed
  expect(errors, errors.join('\n')).toEqual([])
})
