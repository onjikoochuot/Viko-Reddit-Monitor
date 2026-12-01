// Subreddit filters in the Reddit search tabs and Reddit work, with a pretend Supabase. Nothing touches real data.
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

test('names are read with or without r/, links and commas', async ({ page }) => {
  await open(page)
  expect(await page.evaluate(() => sfParse('r/Memes, /r/NSFW\nfunny https://www.reddit.com/r/AskReddit/ x r/memes'))).toEqual(['memes', 'nsfw', 'funny', 'askreddit'])
})

test('"Only" searches inside the subreddits through the API; "Also" adds them; "Never" only hides', async ({ page }) => {
  await open(page)
  const q = await page.evaluate(() => [sfExpand({ on: true, mode: 'only', subs: ['a', 'b'] }, 'saw'), sfExpand({ on: true, mode: 'also', subs: ['a'] }, 'saw'), sfExpand({ on: true, mode: 'never', subs: ['a'] }, 'saw'), sfExpand({ on: false, mode: 'only', subs: ['a'] }, 'saw')])
  expect(q).toEqual([['saw subreddit:a', 'saw subreddit:b'], ['saw', 'saw subreddit:a'], ['saw'], ['saw']])
})

for (const theme of ['light', 'dark']) {
  test(`Search topics: never-filter hides results with a clear count, one click turns it off, a set is saved for the team (${theme})`, async ({ page }) => {
    const errors = await open(page, theme)
    await page.evaluate(() => {
      const t = Math.floor(Date.now() / 1000) - 3600, r = RS()
      r.q = 'saw'; r.res = [{ id: 'a', title: 'best saw', selftext: '', subreddit: 'woodworking', score: 5, num_comments: 2, created_utc: t }, { id: 'b', title: 'saw meme', selftext: '', subreddit: 'memes', score: 50, num_comments: 9, created_utc: t }, { id: 'c', title: 'saw nsfw', selftext: '', subreddit: 'NSFW', score: 1, num_comments: 0, created_utc: t }]
      ST.tab = 'rsearch'; draw()
    })
    const before = await page.evaluate(() => rsShown().length)
    await page.locator('details.sfdd summary').first().click()
    await page.locator('details.sfdd textarea').first().fill('r/memes, nsfw')
    await page.locator('details.sfdd textarea').first().dispatchEvent('change')
    expect(await page.evaluate(() => rsShown().map((p) => p.id))).toEqual(['a'])
    await expect(page.locator('.chip.sfon').first()).toContainText('Never: r/memes, r/nsfw · hid 2 results')
    await page.locator('button:has-text("Turn off")').first().click()
    expect(await page.evaluate(() => rsShown().length)).toBe(before)
    await page.locator('button:has-text("Turn subreddit filter on")').first().click()
    expect(await page.evaluate(() => rsShown().length)).toBe(1)
    // remembered after reload (per person), and saved as a named set for the team
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rm_sf_rs')).subs)).toEqual(['memes', 'nsfw'])
    await page.locator('details.sfdd summary').first().click()
    await page.fill('#sf_n_rs', 'Skip NSFW and meme subs')
    await page.locator('#sf_b_rs').selectOption('b1')
    await page.locator('button:has-text("Save as set")').first().click()
    const ins = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'sub_filter_sets' && x.op === 'insert').pop().payload)
    expect([ins.name, ins.mode, ins.subs, ins.brand_id]).toEqual(['Skip NSFW and meme subs', 'never', ['memes', 'nsfw'], 'b1'])
    expect(errors).toEqual([])
  })
}

test('Only these: results outside the subreddits are hidden and the search plan goes inside them', async ({ page }) => {
  const errors = await open(page)
  const r = await page.evaluate(() => {
    const sf = SF('rs'); Object.assign(sf, { on: true, mode: 'only', subs: ['woodworking'], txt: 'woodworking' })
    const t = Math.floor(Date.now() / 1000), R = RS(); R.q = 'saw'; R.res = [{ id: 'a', title: 'saw', subreddit: 'woodworking', created_utc: t }, { id: 'b', title: 'saw', subreddit: 'tools', created_utc: t }]
    return { shown: rsShown().map((p) => p.id), plan: sfQueries('rs', 'saw') }
  })
  expect(r).toEqual({ shown: ['a'], plan: ['saw subreddit:woodworking'] })
  expect(errors).toEqual([])
})

test('Reddit work: the filter is in the Find posts form and goes with the search job', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => { const q = FQ(); q.bid = 'b1'; q.prof = q.prof || {}; q.view = 'find'; ST.tab = 'find'; draw() })
  await page.waitForFunction(() => !!document.querySelector('#app details.sfdd'), null, { timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(300)
  const has = await page.evaluate(() => !!document.querySelector('#app details.sfdd'))
  expect(has).toBe(true)
  const kw = await page.evaluate(() => { Object.assign(SF('fq'), { on: true, mode: 'only', subs: ['spain'], txt: 'spain' }); const sf = SF('fq'); return sfActive(sf) ? { mode: sf.mode, subs: sf.subs.slice() } : null })
  expect(kw).toEqual({ mode: 'only', subs: ['spain'] })
  expect(errors).toEqual([])
})
