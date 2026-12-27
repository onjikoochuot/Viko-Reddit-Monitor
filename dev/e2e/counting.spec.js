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
  expect(await page.locator('#bl .task').count()).toBe(3); await page.locator('#cnOld button').click(); expect(await page.locator('#bl .task').count()).toBe(5); expect(await live()).toBe('3')
  const r = await page.evaluate(() => { const x = lrGet('round', 'b1').rule, D = 864e5, n = Date.parse(x.next); return { every: x.every, days: Math.round((n - cnDay0()) / D), later: [0, 1, 6.9, 7, 15].map((d) => Math.round((cnAt(x, n + d * D).from - n) / D)), before: cnAt(x, Date.now()).from === Date.parse(x.from), moved: ST.tasks.filter((t) => t.archived_at).length } })
  expect(r).toEqual({ every: 7, days: 7, later: [0, 0, 0, 7, 14], before: true, moved: 0 })
  // a number of days, own repeat, then every brand
  await page.evaluate(() => { if (ST.panel !== 'round') pn('round') }); await from('Past days'); await page.locator('#roundBox input[type=number]').first().fill('6'); await page.locator('#roundBox input[type=number]').first().dispatchEvent('change'); await expect(page.locator('#cnSay')).toContainText('2 published items count now')
  await ev('Every … days'); await page.locator('#roundBox input[type=number]').nth(1).fill('3'); await page.locator('#roundBox input[type=number]').nth(1).dispatchEvent('change'); await expect(page.locator('#cnSay')).toContainText('every 3 days')
  await page.locator('#roundBox button', { hasText: 'Use for all brands' }).click(); await expect.poll(() => page.evaluate(() => !!cnRule('b2') && cnRule('b2').every)).toBe(3)
  await from('Now'); await ev('Never'); await expect(page.locator('#cnSay')).toContainText('0 published items count now, 5 older ones do not'); await page.locator('#roundBox .p', { hasText: 'Save for this brand' }).click(); await expect(page.locator('#roundBox')).toContainText('does not start again by itself')
  await from('All work'); await page.locator('#roundBox .p', { hasText: 'Save for this brand' }).click(); await expect(page.locator('.kpi .k-live b').first()).toHaveText('5'); expect(await page.locator('#cnOld').count()).toBe(0)
  expect(errors).toEqual([])
})
test('phone width: nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 }); const errors = await H.open(page, { db }); await page.evaluate(() => { ST.tab = 'brands'; openBrand('b1'); pn('round') }); await page.locator('#roundBox').waitFor()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true); if (process.env.SHOTS) await page.locator('#roundBox').screenshot({ path: '/tmp/cn_phone.png' }); expect(errors).toEqual([])
})
