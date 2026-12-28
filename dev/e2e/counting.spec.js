// Counting per brand: buttons, repeat, what is counted, and nothing else changes.
const { test, expect } = require('@playwright/test')
const H = require('./helper')
test.beforeAll(H.start); test.afterAll(H.stop)
const db = (DB) => {
  const D = 864e5, iso = (d) => new Date(Date.now() - d * D).toISOString()
  DB.brands.push({ id: 'b2', name: 'Second', status: 'live', access: 'team', created_at: iso(90), archived_at: null, trashed_at: null })
  DB.tasks = []; DB.pieces = []
  ;[1, 5, 10, 20, 40].forEach((d, i) => { DB.tasks.push({ id: 'x' + i, brand_id: 'b1', kind: 'comment', seq: i + 1, sub: 'tools', label: '', thread: 'https://www.reddit.com/r/tools/comments/abc12' + i + '/a/', created_at: iso(d), archived_at: null, trashed_at: null }); DB.pieces.push({ id: 'y' + i, task_id: 'x' + i, brand_id: 'b1', kind: 'comment', sort: 0, body: 'Words of comment ' + d + ' days', url: 'https://www.reddit.com/r/tools/comments/abc12' + i + '/a/k' + i + '/', published_at: iso(d), status: 'live', score: 1, hist: [{ t: 1, s: 'live' }], created_at: iso(d) }) })
}
for (const ui of ['old', 'new']) test('choose a start and a repeat (' + ui + ' design)', async ({ page }) => {
  const errors = await H.open(page, { ui, db }); page.on('dialog', (d) => d.accept())
  await page.evaluate(() => { ST.tab = 'brands'; openBrand('b1') }); const live = () => page.locator('.kpi .k-live b').first().innerText()
  expect(await live()).toBe('5')
  await page.evaluate(() => pn('round')); await expect(page.locator('#roundBox')).toContainText('Counting all work')
  const from = (t) => page.locator('#cnFromB button', { hasText: t }).click(), ev = (t) => page.locator('#cnEvB button', { hasText: t }).click()
  await from('Past 2 weeks'); await expect(page.locator('#cnSay')).toContainText('3 published items count now, 2 older ones do not')
  await ev('Every week'); await expect(page.locator('#cnSay')).toContainText('then every week')
  if (process.env.SHOTS) await page.screenshot({ path: '/tmp/cn_' + ui + '.png' })
  await page.locator('#roundBox .p', { hasText: 'Save for this brand' }).click()
  await expect(page.locator('.kpi .k-live b').first()).toHaveText('3'); await expect(page.locator('#cnOld')).toContainText('2 older items are not counted')
  expect(await page.locator('#bl .task').count()).toBe(3); await page.locator('#cnOld button').click(); await expect(page.locator('#oldw')).toContainText('Live (2)'); expect(await page.locator('#bl .task').count()).toBe(2); await page.evaluate(() => draw(true)); expect(await page.locator('#bl .task').count()).toBe(2); await page.locator('#oldw button', { hasText: 'Current work' }).click(); expect(await page.locator('#bl .task').count()).toBe(3); expect(await live()).toBe('3')
  const r = await page.evaluate(() => { const x = lrGet('round', 'b1').rule, D = 864e5, n = Date.parse(x.next); return { every: x.every, days: Math.round((n - cnDay0()) / D), later: [0, 1, 6.9, 7, 15].map((d) => Math.round((cnAt(x, n + d * D).from - n) / D)), before: cnAt(x, Date.now()).from === Date.parse(x.from), moved: ST.tasks.filter((t) => t.archived_at).length } })
  expect(r).toEqual({ every: 7, days: 7, later: [0, 0, 0, 7, 14], before: true, moved: 0 })
  // a number of days, own repeat, then every brand
  await page.evaluate(() => { if (ST.panel !== 'round') pn('round') }); await from('Past days'); await page.locator('#roundBox input[type=number]').first().fill('6'); await page.locator('#roundBox input[type=number]').first().dispatchEvent('change'); await expect(page.locator('#cnSay')).toContainText('2 published items count now')
  await ev('Every … days'); await page.locator('#roundBox input[type=number]').nth(1).fill('3'); await page.locator('#roundBox input[type=number]').nth(1).dispatchEvent('change'); await expect(page.locator('#cnSay')).toContainText('every 3 days')
  await page.locator('#roundBox button', { hasText: 'Use for all brands' }).click(); await expect.poll(() => page.evaluate(() => !!cnRule('b2') && cnRule('b2').every)).toBe(3); await page.waitForTimeout(400) // the save ends with its own redraw
  await from('Now'); await ev('Never'); await expect(page.locator('#cnSay')).toContainText('0 published items count now, 5 older ones do not'); await page.locator('#roundBox .p', { hasText: 'Save for this brand' }).click(); await expect(page.locator('#roundBox')).toContainText('does not start again by itself')
  await from('All work'); await page.locator('#roundBox .p', { hasText: 'Save for this brand' }).click(); await expect(page.locator('.kpi .k-live b').first()).toHaveText('5'); expect(await page.locator('#cnOld').count()).toBe(0)
  expect(errors).toEqual([])
})
test('phone width: nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 }); const errors = await H.open(page, { db }); await page.evaluate(() => { ST.tab = 'brands'; openBrand('b1'); pn('round') }); await page.locator('#roundBox').waitFor()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true); if (process.env.SHOTS) await page.locator('#roundBox').screenshot({ path: '/tmp/cn_phone.png' }); expect(errors).toEqual([])
})
for (const ui of ['old', 'new']) test('previous batch: only the one just before, with its report (' + ui + ' design)', async ({ page }) => {
  const errors = await H.open(page, { ui, db }); page.on('dialog', (d) => d.accept())
  await page.evaluate(() => { ST.tab = 'brands'; openBrand('b1') }); await expect(page.locator('.kpi').first()).toBeVisible(); expect(await page.locator('#pb:visible').count()).toBe(0) // all work: no batches
  // work of 1, 5, 10, 20 and 40 days ago; counting from 7 days ago, every 7 days: the batch before is days 7 to 14
  const set = (rule) => page.evaluate(async (r) => { await lrSave('round', 'b1', r); CNC.at = 0; draw() }, rule), day = (n) => page.evaluate((n) => new Date(cnDay0() - n * 864e5).toISOString(), n)
  await set({ from: await day(7), every: 7, next: await day(-1) }); await expect(page.locator('#pb')).toHaveText('Show previous batch'); await page.locator('#pb button').click(); await page.locator('#pb button', { hasText: 'Hide' }).click(); await expect(page.locator('#pb')).toHaveText('Show previous batch'); await page.locator('#pb button').click(); await expect(page.locator('#pb')).toContainText('See the 1 item')
  // counting that has rolled on: the period just before, never the older ones
  await set({ from: await day(30), every: 7, next: await day(23) }); await expect(page.locator('#pb')).toContainText('See the 1 item'); expect(await page.evaluate(() => { const v = cnPrev('b1'); return [(cnDay0() - v.from) / 864e5, (cnDay0() - v.to) / 864e5] })).toEqual([9, 2])
  // counted once from a date: everything before it, or from where the count stood before
  await set({ from: await day(15), every: 0, next: null }); await expect(page.locator('#pb')).toContainText('See the 2 items')
  await set({ from: await day(15), every: 0, next: null, prev: await day(30) }); await expect(page.locator('#pb')).toContainText('See the 1 item')
  await expect(page.locator('#pb button.p')).toHaveText('Make its report'); await page.locator('#pb button.p').click()
  await expect.poll(() => page.evaluate(() => (window.MOCK_LOG || []).filter((x) => x.table === 'report_jobs' && x.op === 'insert').length)).toBe(1)
  const j = await page.evaluate(() => window.MOCK_LOG.find((x) => x.table === 'report_jobs' && x.op === 'insert').payload); expect(j.pairs.length).toBe(1); expect(j.date_from).toBe(await page.evaluate(() => ymd(new Date(cnDay0() - 30 * 864e5).toISOString())))
  // the finished report of these dates is the one to download
  await page.evaluate(() => { const I = pbInfo(ST.brands.find((b) => b.id === 'b1')); PB.jobs.b1 = [{ id: 'r1', status: 'done', file_path: 'x.pdf', created_at: new Date().toISOString(), date_from: I.a, date_to: I.z }]; PB.at.b1 = Date.now(); draw() })
  await expect(page.locator('#pb button.p')).toHaveText('Download its report')
  if (process.env.SHOTS) await page.locator('#pb').screenshot({ path: '/tmp/pb_' + ui + '.png' })
  // changing the count keeps the batch that has just ended in view
  const pl = await page.evaluate(() => { ST.cn = { bid: 'b1', k: 'now', n: 10, e: 0, en: 10 }; const old = roundOf('b1').from; return cnPlan(ST.brands.find((b) => b.id === 'b1')).rule.prev === old }); expect(pl).toBe(true)
  await page.setViewportSize({ width: 390, height: 900 }); expect(await page.evaluate(() => document.getElementById('pb').scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})
for (const ui of ['old', 'new']) test('Archive: a page with the live work that is not counted now (' + ui + ' design)', async ({ page }) => {
  const errors = await H.open(page, { ui, db }); page.on('dialog', (d) => d.accept())
  await page.evaluate(async () => { MOCK_DB.pieces.find((p) => p.id === 'y4').status = 'removed'; MOCK_DB.tasks.find((x) => x.id === 'x1').archived_at = new Date().toISOString(); await reload(); ST.tab = 'brands'; await lrSave('round', 'b1', { from: new Date(cnDay0() - 7 * 864e5).toISOString(), every: 0, next: null }); CNC.at = 0; openBrand('b1') })
  await expect(page.locator('#bl .task')).toHaveCount(1); await page.locator('button', { hasText: /^Archive \(3 live\)$/ }).first().click()
  const cards = page.locator('#bl .task'); await expect(cards).toHaveCount(3) // 10 and 20 days old, and the one archived by hand
  await page.locator('#oldw .tb', { hasText: 'Deleted (1)' }).click(); await expect(cards).toHaveCount(1); await page.locator('#oldw .tb', { hasText: 'All (4)' }).click(); await expect(cards).toHaveCount(4)
  await page.locator('#tq').fill('20 days'); await expect(cards).toHaveCount(1); await page.locator('#tq').fill('')
  if (process.env.SHOTS) await page.screenshot({ path: '/tmp/arc_' + ui + '.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.locator('#oldw button', { hasText: '← Current work' }).click(); await expect(cards).toHaveCount(1); expect(errors).toEqual([])
})
for (const ui of ['old', 'new']) test('report of the current batch: from the exact moment the count started (' + ui + ' design)', async ({ page }) => {
  const errors = await H.open(page, { ui, db }); page.on('dialog', (d) => d.accept())
  // the count starts one hour after the comment of 5 days ago: same day, but it belongs to the batch before
  await page.evaluate(async () => { MOCK_DB.pieces.find((p) => p.id === 'y0').status = 'live'; await reload(); ST.tab = 'brands'; const p = ST.pieces.find((x) => x.id === 'y1'); await lrSave('round', 'b1', { from: new Date(Date.parse(p.published_at) + 1000).toISOString(), every: 0, next: null }); CNC.at = 0; openBrand('b1'); mkRepOpen('b1') })
  const box = page.locator('.cb', { hasText: 'Make a report of work done' }); await box.locator('button', { hasText: 'Current batch' }).click()
  await expect(box).toContainText('1 item'); await box.locator('button', { hasText: 'All time' }).click(); await expect(box).toContainText('5 items'); await box.locator('button', { hasText: 'Current batch' }).click()
  if (process.env.SHOTS) await box.screenshot({ path: '/tmp/cb_' + ui + '.png' })
  await box.locator('button', { hasText: 'Make the report' }).click()
  await expect.poll(() => page.evaluate(() => (window.MOCK_LOG || []).filter((x) => x.table === 'report_jobs' && x.op === 'insert').length)).toBe(1)
  const j = await page.evaluate(() => window.MOCK_LOG.find((x) => x.table === 'report_jobs' && x.op === 'insert').payload); expect(j.pairs.map((p) => p.piece_id)).toEqual(['y0']); expect(j.range_label).toMatch(/^Current batch \(/); expect(errors).toEqual([])
})
