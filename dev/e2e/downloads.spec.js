// The Downloads box: progress, choosing the place, one fixed folder, opening the file, and nothing is ever lost.
const { test, expect } = require('@playwright/test')
const { start, stop, open } = require('./helper')
test.beforeAll(start); test.afterAll(stop)

// pretend folder and "save as" window of the browser
const fakeFs = () => {
  window.SAVED = {}; window.ASKED = []
  const handle = (name) => ({ name, createWritable: async () => { const ps = []; return { write: async (b) => { ps.push(b) }, close: async () => { window.SAVED[name] = await new Blob(ps).text() }, abort: async () => {} } } })
  window.showSaveFilePicker = async (o) => { window.ASKED.push(o.suggestedName); if (window.CANCEL) { const e = new Error('x'); e.name = 'AbortError'; throw e } return handle(window.AS || o.suggestedName) }
  window.showDirectoryPicker = async () => ({ name: 'My reports', queryPermission: async () => 'granted', requestPermission: async () => 'granted', getFileHandle: async (n, o) => { if (!(o && o.create) && !(n in window.SAVED)) { const e = new Error('no'); e.name = 'NotFoundError'; throw e } return handle(n) } })
}

test('asks where to save, shows the file top right, and opens it', async ({ page, context }) => {
  await page.addInitScript(fakeFs); const errors = await open(page)
  await page.evaluate(() => { window.AS = 'chosen.txt'; fsave('report.txt', 'hello report', 'text/plain') })
  await expect(page.locator('#rmdl')).toContainText('Saved as chosen.txt')
  expect(await page.evaluate(() => [ASKED, SAVED['chosen.txt']])).toEqual([['report.txt'], 'hello report'])
  const r = await page.locator('#rmdl').boundingBox(); expect(r.x + r.width).toBeGreaterThan(1200); expect(r.y).toBeLessThan(120) // top right
  const [tab] = await Promise.all([context.waitForEvent('page'), page.click('#rmdl [data-do="open"]')])
  await tab.waitForURL(/^blob:/); expect(await tab.evaluate(() => document.body.innerText)).toContain('hello report')
  await page.click('#rmdl [data-do="close"]'); await expect(page.locator('#rmdl')).toBeHidden()
  await page.click('#rmdl_b'); await expect(page.locator('#rmdl')).toBeVisible()
  expect(errors).toEqual([])
})

test('one fixed folder: no questions, and an older file with the same name is never replaced', async ({ page }) => {
  await page.addInitScript(fakeFs); await open(page)
  await page.evaluate(() => fsave('a.txt', 'one', 'text/plain')); await expect(page.locator('#rmdl')).toContainText('Saved')
  await page.selectOption('#rmdl select', 'folder'); await expect(page.locator('#rmdl')).toContainText('Choose another folder')
  await page.evaluate(() => { ASKED.length = 0; fsave('a.txt', 'two', 'text/plain') })
  await expect(page.locator('#rmdl')).toContainText('in My reports')
  expect(await page.evaluate(() => [ASKED.length, SAVED['a.txt'], SAVED['a (2).txt']])).toEqual([0, 'one', 'two'])
})

test('closing the question loses nothing: Save as is still there', async ({ page }) => {
  await page.addInitScript(fakeFs); await open(page)
  await page.evaluate(() => { window.CANCEL = true; fsave('b.txt', 'keep me', 'text/plain') })
  await expect(page.locator('#rmdl')).toContainText('Not saved')
  await page.evaluate(() => { window.CANCEL = false }); await page.click('#rmdl [data-do="again"]')
  await expect(page.locator('#rmdl')).toContainText('Saved as b.txt'); expect(await page.evaluate(() => SAVED['b.txt'])).toBe('keep me')
})

test('browsers without folder choice, Excel and PDF makers, and links from the server all go through the box', async ({ playwright }) => {
  // its own browser: headless Edge closes itself after any real download (also on a blank page), which would break the next test
  const own = await playwright.chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge' }), page = await own.newPage()
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showDirectoryPicker }); await open(page)
  const dl = (f) => Promise.all([page.waitForEvent('download'), page.evaluate(f)]).then((x) => x[0].suggestedFilename())
  expect(await dl(() => fsave('c.txt', 'x', 'text/plain'))).toBe('c.txt')
  expect(await dl(() => mkBook([['One', [['a', 'b']]]], 'book.xlsx'))).toBe('book.xlsx')
  await page.addScriptTag({ url: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js' })
  expect(await dl(() => { const d = new jspdf.jsPDF(); d.text('hi', 10, 10); d.save('d.pdf') })).toBe('d.pdf')
  expect(await dl(() => { const a = document.createElement('a'); a.href = location.origin + '/manifest.webmanifest'; a.download = 'server.json'; a.click() })).toBe('server.json')
  await expect(page.locator('#rmdl .rmdl-i')).toHaveCount(4)
  await expect(page.locator('#rmdl')).toContainText("browser's Downloads folder")
  await own.close().catch(() => {})
})

for (const width of [390, 360]) test('on a phone ' + width + ' wide the box and its button fit the screen', async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await page.addInitScript(fakeFs); await open(page)
  await page.evaluate(() => { ST.tab = 'brands'; draw(); fsave('a-very-long-file-name-for-a-client-report-2026-12-12-to-2026-12-19.txt', 'x', 'text/plain') })
  await expect(page.locator('#rmdl')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test('a name typed without an ending is still saved as a PDF that opens', async ({ page }) => {
  await page.addInitScript(fakeFs); await open(page)
  const [d] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => { window.OPTS = null; const p = window.showSaveFilePicker; window.showSaveFilePicker = (o) => { window.OPTS = o; return p(o) }; window.AS = 'cccu'; RMF.save('reddit-links-posts.pdf', new Blob(['%PDF-1.5 x'], { type: 'application/pdf' })) })])
  expect(d.suggestedFilename()).toBe('cccu.pdf'); await expect(page.locator('#rmdl')).toContainText('cccu.pdf')
  expect(await page.evaluate(() => [OPTS.types[0].accept['application/pdf'], OPTS.excludeAcceptAllOption, 'cccu' in SAVED])).toEqual([['.pdf'], true, false])
  await page.evaluate(() => { window.AS = 'cccu.pdf'; RMF.save('reddit-links-posts.pdf', new Blob(['%PDF-1.5 y'], { type: 'application/pdf' })) }) // what Chrome does by itself
  await expect.poll(() => page.evaluate(() => SAVED['cccu.pdf'])).toBe('%PDF-1.5 y')
})
