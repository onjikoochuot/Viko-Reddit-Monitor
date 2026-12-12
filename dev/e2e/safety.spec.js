// Safety and roles: text from outside never runs as code, each role sees only its own pages, the public work link, Back and Forward, typing is never wiped.
const { test, expect } = require('@playwright/test')
const { start, stop, open } = require('./helper')
test.beforeAll(start); test.afterAll(stop)
test.describe.configure({ timeout: 180000 })

const PANELS = ['', 'notes', 'drafts', 'archive', 'trash', 'round']
const poison = (DB) => {
  const X = '"\'><img src=x onerror="window.XSS=1"><script>window.XSS=1</' + 'script>'
  const keep = /^(id|.*_id|status|kind|role|access|created_by|submitted_by|assignee|k|key|level|email|day|token|.*token|period)$/, iso = /^\d{4}-\d\d-\d\d/
  Object.values(DB).forEach((rows) => Array.isArray(rows) && rows.forEach((r) => { if (r && typeof r === 'object') Object.keys(r).forEach((k) => { if (typeof r[k] === 'string' && !keep.test(k) && !iso.test(r[k]) && !/^https?:/.test(r[k])) r[k] += X }) }))
  ;(DB.pieces || []).forEach((p, i) => { if (i % 2 && p.url) p.url = 'javascript:window.XSS=1//reddit.com/r/x/comments/a/b/'; p.links = ['javascript:window.XSS=1'] })
  ;(DB.tasks || []).forEach((t) => { t.thread = 'javascript:window.XSS=1//reddit.com/' })
}
for (const ui of ['old', 'new']) test('harmful text and links are shown as plain text everywhere (' + ui + ' design)', async ({ page }) => {
  await open(page, { ui, db: poison }); page.on('dialog', (d) => d.dismiss().catch(() => {}))
  const tabs = await page.evaluate(() => navTabs().map((t) => t[0])), bad = []
  for (const [t, p, b] of tabs.map((t) => [t, '', 0]).concat(PANELS.map((p) => ['brands', p, 1]))) {
    await page.evaluate(([t, p, b]) => { ST.tab = t; ST.bid = b ? 'b1' : null; ST.panel = p; draw() }, [t, p, b]); await page.waitForTimeout(250)
    const r = await page.evaluate(() => ({ x: window.XSS, imgs: document.querySelectorAll('img[src="x"]').length, js: [...document.querySelectorAll('a[href]')].filter((a) => /^\s*javascript:/i.test(a.getAttribute('href')) && /XSS/.test(a.getAttribute('href'))).length }))
    if (r.x || r.imgs || r.js) bad.push([t, p, JSON.stringify(r)].join(' '))
  }
  expect(bad).toEqual([])
})

test('each role sees only its own pages', async ({ browser }) => {
  const seen = {}
  for (const role of ['admin', 'manager', 'member']) {
    const page = await (await browser.newContext()).newPage(), errors = await open(page, { role })
    seen[role] = await page.evaluate(() => navTabs().map((t) => t[0]))
    for (const t of seen.admin) { await page.evaluate((t) => { ST.tab = t; ST.bid = null; draw() }, t); await page.waitForTimeout(150) }
    expect(errors, role).toEqual([]); await page.context().close()
  }
  expect(seen.admin).toEqual(expect.arrayContaining(['brands', 'acc', 'team', 'set']))
  expect(seen.manager).not.toContain('set'); for (const t of ['acc', 'team', 'set', 'clients']) expect(seen.member).not.toContain(t)
})

test('the public work link works with only the fields the database now gives, and shows no menu', async ({ page }) => {
  const errors = await open(page, { hash: '#open=TOK', db: (DB) => {
    window.MOCK_RPC = { open_brand: () => ({ data: { brand: { id: 'b1', name: 'Acme Tools', due_on: null }, tasks: DB.tasks.filter((t) => t.brand_id === 'b1').map((t) => ({ id: t.id, label: t.label, sub: t.sub, thread: t.thread, kind: t.kind, seq: t.seq, brand_id: 'b1', due_on: null })),
      pieces: DB.pieces.filter((p) => p.brand_id === 'b1').map((p) => { const o = Object.assign({}, p); ['hist', 'submitted_by', 'author', 'fix_note', 'fix_by'].forEach((k) => delete o[k]); return o }) }, error: null }) } } })
  await expect(page.locator('#app')).toContainText('Acme Tools', { timeout: 15000 }); await page.waitForTimeout(500)
  expect(await page.locator('#xback:visible, .xback2:visible').count()).toBe(0); expect(errors).toEqual([])
})

test('Back, Forward and Back again keep working; one Back button on screen', async ({ page }) => {
  await open(page); const at = () => page.evaluate(() => ST.tab + '/' + (ST.bid || ''))
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = null; draw() }); await page.waitForTimeout(120)
  await page.evaluate(() => { ST.bid = 'b1'; ST.panel = ''; draw() }); await page.waitForTimeout(120)
  await page.evaluate(() => { ST.bid = null; ST.tab = 'acc'; draw() }); await page.waitForTimeout(120)
  await page.goBack(); await expect.poll(at).toBe('brands/b1'); await page.goBack(); await expect.poll(at).toBe('brands/')
  await page.goForward(); await expect.poll(at).toBe('brands/b1'); await page.goForward(); await expect.poll(at).toBe('acc/')
  expect(await page.locator('#xback:visible, .xback2:visible').count()).toBe(1)
  await page.locator('#xback:visible, .xback2:visible').click(); await expect.poll(at).toBe('brands/b1')
})

test('the refresh every 30 seconds never wipes what someone is typing', async ({ page }) => {
  await open(page); await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; ST.panel = ''; draw() })
  const box = page.locator('#app input[type=url]:visible, #app input[placeholder*="link" i]:visible, #app textarea:visible').first(); await box.fill('half typed link')
  await page.evaluate(async () => { await load(); draw(true) }); await page.waitForTimeout(300)
  expect(await page.evaluate(() => [...document.querySelectorAll('#app input, #app textarea')].some((e) => e.value === 'half typed link'))).toBe(true)
})
