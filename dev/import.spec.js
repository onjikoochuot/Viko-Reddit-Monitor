// Import screen in a real browser with a pretend Supabase and a pretend AI (no network, no cost).
const { test, expect } = require('@playwright/test')
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..')
let server, base
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res)
  })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port
})
test.afterAll(() => server && server.close())

const TH = 'https://www.reddit.com/r/tools/comments/abc123/best_cordless_drill/'
const PASTE = `Task 1\nSubreddit: r/tools\nTitle: Which cordless drill lasts? 🔧\nBody: Mine died after a year.\nAny tips?\nComment 1 of 2 under post 1: Get one with a brushless motor.\nComment 2 of 2 under post 1: Batteries matter more than the drill.\n\nTask 2\nBrand: Second Brand\nThread: ${TH}\nComment: I had the same problem last winter.`
const AI = JSON.stringify([
  { k: 'post', task: '1', sub: 'tools', title: 'Which cordless drill lasts?', body: 'Mine died after a year. Any tips?' },
  { k: 'comment', task: '1', body: 'Get one with a brushless motor.' },
  { k: 'comment', task: '1', body: 'Batteries matter more than the drill.' },
  { k: 'comment', task: '2', link: TH, body: 'I had the same problem last winter.', brand: 'Second Brand' },
])

async function open(page, theme, ai) {
  const errors = [], dialogs = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept() })
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.addInitScript((t) => { try { localStorage.setItem('rm_theme', t); localStorage.removeItem('rm_imp_paste') } catch (e) {} }, theme)
  await page.goto(base + '/index.html')
  await page.waitForFunction(() => typeof draw === 'function' && typeof me !== 'undefined' && me && ST.brands && ST.brands.length > 0, null, { timeout: 15000 })
  await page.evaluate(({ ai }) => {
    MOCK_DB.brands.push({ id: 'b2', name: 'Second Brand', status: 'live', access: 'team', created_at: new Date().toISOString(), archived_at: null, trashed_at: null })
    window.AI_CALLS = 0
    sb.functions.invoke = async (fn, { body }) => {
      window.AI_CALLS++
      await new Promise((r) => setTimeout(r, 400))
      if (ai === 'down') return { data: null, error: { message: 'x', context: { status: 546, json: async () => { throw new Error('no json') } } } }
      return { data: { ok: true, answer: ai, cost: 0.002 }, error: null }
    }
  }, { ai })
  await page.evaluate(async () => { await load(); ST.tab = 'brands'; ST.bid = 'b1'; ST.panel = 'import'; draw() })
  return { errors, dialogs }
}

for (const theme of ['light', 'dark']) {
  test(`paste: AI reads, panel closed and redrawn mid-way, preview checked, import (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { errors, dialogs } = await open(page, theme, AI)
    await page.fill('#imp_paste', PASTE)
    await page.click('text=Read with AI')
    // close the panel and redraw while the AI is reading: this used to crash with "Cannot set properties of null"
    await page.evaluate(() => { pn('import'); draw(); draw() })
    await page.waitForTimeout(1200)
    await page.evaluate(() => { pn('import') })
    await page.waitForSelector('.impc', { timeout: 8000 })
    const cards = await page.locator('.impc').count()
    expect(cards).toBe(2)
    // exact text from the original came back (emoji and line break the fake AI dropped)
    expect(await page.locator('.impc').first().locator('.impl input').first().inputValue()).toBe('Which cordless drill lasts? 🔧')
    expect(await page.locator('.impc').first().locator('textarea').first().inputValue()).toBe('Mine died after a year.\nAny tips?')
    expect(await page.content()).toContain('names another brand')
    await page.locator('#imp').screenshot({ path: `test-results/import-preview-${theme}.png` })
    // the paste is kept through a redraw
    await page.evaluate(() => draw())
    expect(await page.inputValue('#imp_paste')).toBe(PASTE)
    await page.click('text=Import 2 tasks')
    await page.waitForSelector('text=Import done', { timeout: 8000 })
    const log = await page.evaluate(() => MOCK_LOG.filter((x) => x.op === 'insert'))
    const tasks = log.filter((x) => x.table === 'tasks').map((x) => x.payload), pieces = log.filter((x) => x.table === 'pieces').flatMap((x) => x.payload)
    expect(tasks.map((t) => t.brand_id)).toEqual(['b1', 'b2'])
    expect(pieces.length).toBe(4)
    expect(pieces[0].ptitle).toBe('Which cordless drill lasts? 🔧')
    expect(await page.locator('#imp').innerText()).toContain('2 tasks added: 1 new post, 3 comments; 1 moved to Second Brand')
    expect(await page.inputValue('#imp_paste')).toBe('')
    expect(dialogs).toEqual([])
    expect(errors, errors.join('\n')).toEqual([])
  })
}

test('AI server down: retried once, then the free reading is used, with a clear note and no error pop-up', async ({ page }) => {
  const { errors, dialogs } = await open(page, 'light', 'down')
  await page.fill('#imp_paste', PASTE)
  await page.click('text=Read with AI')
  await page.waitForSelector('.impc', { timeout: 15000 })
  expect(await page.locator('.impc').count()).toBe(2)
  expect(await page.locator('#imp').innerText()).toContain('could not be read by the AI')
  expect(await page.evaluate(() => AI_CALLS)).toBe(2)
  expect(dialogs).toEqual([])
  expect(errors, errors.join('\n')).toEqual([])
})

test('already in the app is left out; a comment with no link must be fixed first', async ({ page }) => {
  const { errors } = await open(page, 'light', '[]')
  await page.fill('#imp_paste', `Thread: https://www.reddit.com/r/tools/comments/abc123/best_saw/\nComment: A reply on somebody else's post.\n===\nComment: a comment with no link at all here`)
  await page.click('text=Read without AI (free)')
  await page.waitForSelector('.impc')
  const txt = await page.locator('#imp').innerText()
  expect(txt).toContain('already done')
  expect(txt).toContain('Needs the Reddit link')
  expect(txt).toContain('Ready to import: 0')
  await page.locator('.impc').nth(1).locator('input[placeholder="Paste the Reddit link"]').fill('https://www.reddit.com/r/tools/comments/xyz9/other/')
  await page.locator('.impc').nth(1).locator('input[placeholder="Paste the Reddit link"]').dispatchEvent('change')
  expect(await page.locator('#imp').innerText()).toContain('Ready to import: 1')
  expect(errors, errors.join('\n')).toEqual([])
})

// Word table, Excel with odd column names, long PDF: read in the browser (pretend AI says nothing, so this is the free reading)
for (const [file, want] of [['08-word-table.docx', 'post+:3 r/HomeImprovement|comment:1 r/tools thread'], ['09-odd-columns.xlsx', 'post+:2 r/tools|post+:2 r/DIY|comment:1 r/tools thread'], ['10-long.pdf', 'post+:3 r/tools|post+:3 r/DIY|post+:3 r/HomeImprovement|post+:3 r/woodworking|post+:3 r/tools|post+:3 r/DIY|post+:3 r/HomeImprovement|post+:3 r/DIY']]) {
  test('sample file ' + file, async ({ page }) => {
    const { errors } = await open(page, 'light', '[]')
    await page.setInputFiles('#imp input[type=file], input[type=file][onchange="onFile(this)"]', path.join(__dirname, 'import-samples', file))
    await page.waitForSelector('.impc', { timeout: 30000 })
    const info = await page.evaluate(() => ({ n: IMP.length, ai: AI_CALLS, shape: IMP.map((t) => IMPX.kindOf(t) + ':' + t.pieces.length + (t.sub ? ' r/' + t.sub : '') + (t.thread ? ' thread' : '')), text: IMS.kind === 'text' ? IMS.text.length : IMS.rows.length }))
    console.log(file, JSON.stringify(info))
    expect(info.shape.join('|')).toBe(want)
    expect(errors, errors.join('\n')).toEqual([])
  })
}

test('tasks moved to the Trash can be imported again; tasks still in the app, or already published, are left out', async ({ page }) => {
  const { errors } = await open(page, 'light', AI)
  const read = () => page.evaluate(async () => { ST.panel = 'import'; draw(); const b = document.getElementById('imp_paste'); b.value = 'Task 1\nSubreddit: r/tools\nTitle: Which workbench fits a small garage?\nBody: I have two metres of wall and need somewhere solid to work.'; impKeep(b.value); await impPaste(0); return IMP.map((t) => [t.on, t.flags.map((f) => f.k)]) })
  expect(await read()).toEqual([[true, []]])
  await page.evaluate(() => doImport()); expect(await read()).toEqual([[false, ['dup']]])
  await page.evaluate(async () => { const t = MOCK_DB.tasks[MOCK_DB.tasks.length - 1]; t.trashed_at = new Date().toISOString(); await load() })
  expect(await read()).toEqual([[true, []]])
  await page.evaluate(async () => { const t = MOCK_DB.tasks[MOCK_DB.tasks.length - 1]; MOCK_DB.pieces.find((p) => p.task_id === t.id).url = 'https://www.reddit.com/r/tools/comments/w1/x/'; await load() })
  expect(await read()).toEqual([[false, ['dup']]])
  expect(errors).toEqual([])
})
