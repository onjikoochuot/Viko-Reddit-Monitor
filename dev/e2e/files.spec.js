// Reading and making files: progress that is true, green only when finished, then download buttons (PDF, Word, text) with real text inside.
const { test, expect } = require('@playwright/test')
const fs = require('fs')
const { start, stop, open } = require('./helper')
test.beforeAll(start); test.afterAll(stop)
const OUT = process.env.FILES_OUT
// the text a person gets when they copy from the PDF (pdftotext, when this computer has it)
const pdfText = (a) => { const p = require('path').join(require('os').tmpdir(), 'rm-test-' + process.pid + '.pdf'); fs.writeFileSync(p, Buffer.from(a)); try { return require('child_process').execFileSync('pdftotext', ['-layout', p, '-']).toString('utf8') } catch (e) { return null } finally { fs.unlinkSync(p) } }

const BODY = 'Hello (test) \\ "quotes" – café €5 ñ.\n\nSecond line with 😀 and 中文 and Привет and مرحبا بكم.'
// pretend Reddit API: slow enough to see the progress
const fake = (BODY) => {
  window.confirm = () => true; window.SLOW = 350; window.FAILREAD = ''
  const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 60, 40); const pic = c.toDataURL('image/png')
  const post = (n) => ({ id: 'p' + n, title: 'Post number ' + n, subreddit: 'tools', author: 'ann', created_utc: 1790000000, score: n, num_comments: 2, selftext: BODY, images: n === 1 ? ['https://i.redd.it/a.png'] : [] })
  apiCall = async (b) => {
    await new Promise((r) => setTimeout(r, window.SLOW))
    if (b.op === 'read' && window.FAILREAD && b.url.includes(window.FAILREAD)) throw new Error('no answer')
    const n = +((b.url || '').match(/comments\/p(\d+)/) || [])[1] || 1
    if (b.op === 'read') return { cost: 0.001, post: post(n), comments: [{ id: 'c1', author: 'bob', body: 'Top comment for ' + n, score: 5, parent: 't3_p', top: true }] }
    if (b.op === 'img') return { images: b.urls.map((u) => ({ url: u, data: pic })) }
    return {}
  }
  window.links = (n) => { const L = LK(); L.res = Array.from({ length: n }, (_, i) => ({ url: 'u' + i, full: 'https://www.reddit.com/r/tools/comments/p' + (i + 1) + '/x/', s: 'live', kind: 'post', post: post(i + 1) })); L.sel = {}; L.read = {} }
  RS().mode = 'links'; links(3); lkTick(true); ST.tab = 'rsearch'; draw(); rsDraw()
}
async function ready(page, ui) { const errors = await open(page, { ui }); await page.evaluate(fake, BODY); await expect(page.locator('[data-job]').first()).toBeVisible(); return errors }

for (const ui of ['old', 'new']) test('links (' + ui + ' look): reading shows progress, turns green at the end, then files can be downloaded', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 }); const errors = await ready(page, ui)
  const read = page.locator('button[data-job]').nth(0), make = page.locator('button[data-job]').nth(1), slot = page.locator('[data-rmj="lk"]')
  await read.click(); await expect(slot).toContainText(/Read(ing)? .*3/)
  await expect(read).toBeDisabled(); await expect(make).toBeDisabled(); await expect(read).not.toHaveClass(/rmj-done|didit|pressed/)
  if (OUT) await page.screenshot({ path: OUT + '/1-reading-' + ui + '.png' })
  await expect(slot).toContainText('3 of 3 read in full'); await expect(slot).toHaveClass(/ok/); await expect(read).toHaveClass(/rmj-done/); await expect(read).toContainText('are read')
  expect(await read.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(30, 138, 94)')
  await page.evaluate(() => { window.SLOW = 1500 }); await make.click(); await expect(slot).toContainText('Getting pictures'); await page.waitForTimeout(1100)
  await expect(make).toContainText('Making the files'); await expect(page.locator('[data-get=pdf]')).toHaveCount(0); expect(await page.locator('button.didit').count()).toBe(0) // not "done" while it still works
  await expect(slot.locator('[data-get=pdf]')).toBeVisible()
  if (OUT) await page.screenshot({ path: OUT + '/2-ready-' + ui + '.png' })
  const F = await page.evaluate(async () => { const f = RMJ.get('lk').files, o = {}; for (const k of ['pdf', 'docx', 'txt']) o[k] = Array.from(new Uint8Array(await f[k].arrayBuffer())); return o })
  if (OUT) for (const k in F) fs.writeFileSync(OUT + '/posts.' + k, Buffer.from(F[k]))
  const pdf = pdfText(F.pdf), txt = Buffer.from(F.txt).toString('utf8')
  if (pdf != null) { expect(pdf).toContain('Post number 2'); expect(pdf).toContain('Hello (test) \\ "quotes" – café €5 ñ.'); expect(pdf).toContain('Привет') } // real text, read back from the file
  expect(txt).toContain('😀 and 中文 and Привет and مرحبا بكم'); expect(txt).toContain('Top comment for 3'); expect(Buffer.from(F.docx).toString('utf8')).toContain('😀 and 中文')
  await page.evaluate(() => { window.showSaveFilePicker = undefined }) // straight to the Downloads folder: a real file each time
  for (const k of ['pdf', 'docx', 'txt']) { await slot.locator('[data-get=' + k + ']').click(); await expect.poll(() => page.evaluate(() => { const x = RMDL.items[0] || {}; return [x.name, x.st, x.blob && x.blob.size, x.where] })).toEqual(['reddit-links-posts.' + k, 'ok', F[k].length, "in your browser's Downloads folder"]) }
  // always visible: next to the buttons (the bar stays on the screen), or in the small card on another page
  await page.evaluate(() => { links(40); rsDraw(); scrollTo(0, 99999) }); await expect(slot).toBeInViewport()
  await page.evaluate(() => { ST.tab = 'brands'; draw() }); await expect(page.locator('#rmj-f [data-get=pdf]')).toBeVisible()
  if (OUT) await page.screenshot({ path: OUT + '/3-card-' + ui + '.png' })
  await page.click('#rmj-f [data-get=hide]'); await expect(page.locator('#rmj-f')).toBeHidden()
  expect(errors).toEqual([])
})

test('a post that cannot be read is said so, and only that one is read again', async ({ page }) => {
  await ready(page); await page.evaluate(() => { window.SLOW = 20; window.FAILREAD = 'p2/' })
  const read = page.locator('button[data-job]').nth(0), slot = page.locator('[data-rmj="lk"]')
  await read.click(); await expect(slot).toContainText('2 of 3 read in full. 1 could not be read'); await expect(read).not.toHaveClass(/rmj-done/); await expect(read).toBeEnabled()
  await page.evaluate(() => { window.FAILREAD = '' }); await read.click(); await expect(slot).toContainText('1 of 1 read in full'); await expect(read).toHaveClass(/rmj-done/)
})

test('Reddit search, other sites and mentions use the same progress and downloads', async ({ page }) => {
  const errors = await ready(page); await page.evaluate(() => { window.SLOW = 30 })
  await page.evaluate(() => { const r = RS(); r.mode = 'search'; r.q = 'saw'; r.time = 'all'; r.res = [1, 2].map((n) => ({ id: 'p' + n, title: 'Post number ' + n, permalink: '/r/tools/comments/p' + n + '/x/', subreddit: 'tools', author: 'ann', created_utc: 1790000000, score: 1, num_comments: 2, selftext: 'x', _tags: [], _from: [] })); rsTick(true) })
  await page.evaluate(() => rsReadTicked()); await expect(page.locator('[data-rmj=rs]')).toContainText('2 of 2 read'); await expect(page.locator('button.rmj-done')).toHaveCount(1)
  await page.evaluate(() => rsPdf()); await expect(page.locator('[data-rmj=rs] [data-get=docx]')).toBeVisible()
  expect(await page.evaluate(() => RMJ.get('rs').files.text)).toContain('Top comment for 2')
  await page.evaluate(() => { RS().mode = 'brand'; const b = BM(); b.name = 'Acme'; b.res = [{ type: 'comment', id: 'c1', sub: 'tools', author: 'bob', text: 'Acme is good', url: 'https://www.reddit.com/r/tools/comments/p1/x/c1/', postUrl: 'https://www.reddit.com/r/tools/comments/p1/x/', postTitle: 'Post number 1', t: 1790000000, score: 3, tone: 'pos' }]; rsDraw() })
  await page.evaluate(() => bmPdf()); await expect(page.locator('[data-rmj=bmbrand] [data-get=txt]')).toBeVisible()
  expect(await page.evaluate(() => RMJ.get('bmbrand').files.text)).toContain('THE COMMENT WE ARE LOOKING AT')
  await page.evaluate(() => { RS().mode = 'other'; const o = OS(); o.site = 'youtube'; o.cat.youtube = []; o.q = 'saws'; o.res = [{ id: 'v1', url: 'https://www.youtube.com/watch?v=1', title: 'Saw video', text: 'about saws', author: 'joe', created_utc: 1790000000, likes: 4, comments: 0, images: [] }]; rsDraw() })
  await page.evaluate(() => osPdf()); await expect(page.locator('[data-rmj=os] [data-get=pdf]')).toBeVisible()
  expect(errors).toEqual([])
})

test('Find posts: files of a saved search, and the job survives a redraw', async ({ page }) => {
  const errors = await ready(page); await page.evaluate(() => { window.SLOW = 30 })
  const r = await page.evaluate(async () => {
    const j = { id: 'j1', brand_id: 'b1', brand_name: 'Acme Tools', status: 'done', created_at: new Date().toISOString(), date_from: '2026-12-01', date_to: '2026-12-20', range_label: 'x', want: 5, keywords: { topics: ['saw'] }, results: [{ title: 'Post number 1', url: 'https://www.reddit.com/r/tools/comments/p1/x/', sub: 'tools', relevance: 70, snippet: 'text here', upvotes: 1, comments: 1, created: '2026-12-02', why: [], images: [] }] }
    MOCK_DB.find_jobs.push(j); ST.tab = 'find'; draw(); FQ().jobs = [j]; await fqPostPdf('j1'); const h = fqJobsHtml(); return { t: RMJ.get('fqj1').files.text, h: h.includes('data-get="docx"') }
  })
  expect(r.t).toContain('text here'); expect(r.h).toBe(true); expect(errors).toEqual([])
})

test('Reddit text is shown like on Reddit in the PDF, Word and text files; text to publish is never changed', async ({ page }) => {
  const errors = await ready(page)
  const F = await page.evaluate(async () => {
    const md = 'I am **sure** &amp; *calm*.\n\n* one [site](https://example.com/a?b=1&amp;c=2)\n* two\n\n&amp;#x200B;\n\n&gt; a quote\n\n|A|B|\n|:-|:-|\n|x1|y1|', mine = 'Keep **this** [exact](https://example.com) text &amp; all'
    const f = await RMF.files('t', ppBlocks({ brand_name: 'Acme' }, [{ title: 'Tea &amp; cake?', url: 'https://www.reddit.com/r/tea/comments/abc/x/', sub: 'tea', author: 'ann', comments: 9, upvotes: 1, read: true, body: md, top: [{ a: 'bob', s: 3, t: '**Yes** do it' }, { a: 'AutoModerator', s: 1, t: 'I am a bot' }], mine }], {}), 'Acme')
    const o = { t: f.text }; for (const k of ['pdf', 'docx']) o[k] = Array.from(new Uint8Array(await f[k].arrayBuffer())); return o
  })
  const all = [F.t, pdfText(F.pdf), Buffer.from(F.docx).toString('utf8')].filter((x) => x != null)
  all.forEach((x) => { expect(x).toContain('sure'); expect(x).not.toMatch(/\*\*sure|\*calm|x200B|\|:-|AutoModerator|\*\*Yes/); expect(x).toContain('**this** [exact](') })
  expect(F.t).toContain('I am sure & calm.'); expect(F.t).toContain('- one site <https://example.com/a?b=1&c=2>'); expect(F.t).toContain('> a quote'); expect(F.t).toContain('1. Tea & cake?'); expect(F.t).toContain('Keep **this** [exact](https://example.com) text &amp; all')
  expect(errors).toEqual([])
})

test('a file still works for very long text and many links', async ({ page }) => {
  await ready(page); const n = await page.evaluate(async () => { const f = await RMF.files('t', [{ k: 'h1', t: 'Long' }, { k: 'md', t: 'see [a](https://x.com/b) and **c** _d_ https://y.com/z '.repeat(1500) + 'x'.repeat(5000) }], 'Long'); return f.pages }); expect(n).toBeGreaterThan(5)
})

test('post files: one post per page, and never "no comments" when Reddit counts some (links and search)', async ({ page }) => {
  await open(page, {}); await page.evaluate(fake, BODY)
  const r = await page.evaluate(async () => {
    const P = (n, c, x) => Object.assign({ id: 'q' + n, title: 'Title ' + n, subreddit: 'tools', author: 'ann', created_utc: 1790000000, score: n, num_comments: c, selftext: 'Text ' + n, permalink: '/r/tools/comments/q' + n + '/t/' }, x)
    const c = (id, author, body, score) => ({ id, author, body, score, parent: 't3_q', top: true })
    const D = [[P(1, 8), []], [P(2, 1), [c('a', 'AutoModerator', 'Welcome', 1)]], [P(3, 0), []], [P(4, 9), [c('d', '[deleted]', '[deleted]', 99)].concat([1, 2, 3, 4, 5, 6].map((k) => c('k' + k, 'u' + k, 'Real ' + k, 10 - k)))], [P(5, 0, { xpost: { sub: 'first' } }), []]]
    const out = {}, get = async (k) => { const f = RMJ.get(k).files; return { txt: await f.txt.text(), pdf: Array.from(new Uint8Array(await f.pdf.arrayBuffer())) } }
    const L = LK(); L.read = {}; L.res = D.map(([p]) => ({ url: 'u', full: 'https://www.reddit.com' + p.permalink, s: 'live', kind: 'post', post: p })); D.forEach(([p, cs], i) => { L.read['l' + i] = { post: p, comments: cs } }); L.sel = {}; await lkPdf(); out.links = await get('lk')
    const S = RS(); S.q = 'tools'; S.res = D.map(([p]) => p); S.sel = {}; S.read = {}; D.forEach(([p, cs]) => { S.read[p.id] = { post: p, comments: cs } }); await rsPdf(); out.search = await get('rs')
    return out
  })
  for (const k in r) {
    const t = r[k].txt
    expect(t, k).toContain('Reddit counts 8 comments here but did not hand over the text'); expect(t).toContain('Only automatic or deleted comments so far'); expect(t.match(/No comments yet/g)).toHaveLength(2)
    expect(t).toMatch(/top comments \(5 of 9\)/i); expect(t).not.toContain('Welcome'); expect(t).toContain('shares one from r/first')
    expect(t).toMatch(/community rules/i); expect(t).toContain('reddit.com/r/tools/about/rules'); expect(t).toContain('1. u/u1')
    expect((Buffer.from(r[k].pdf).toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length, k).toBe(7) // the list, one page for each post, the rules
  }
})

test('Excel files: links can be clicked and money has two decimals; counts stay whole', async ({ page }) => {
  await open(page, {})
  const r = await page.evaluate(() => { const c = (v) => ({ t: typeof v === 'number' ? 'n' : 's', v }), ws = { '!ref': 'A1:D4', A1: c('Brand'), B1: c('Qty'), C1: c('Amount'), D1: c('Link'), A2: c('Acme'), B2: c(3), C2: c(45), D2: c('https://www.reddit.com/r/a/comments/1/'), A4: c('Earnings'), B4: c(12.5) }
    window.XLSX = window.XLSX || { utils: { decode_range: () => ({ s: { r: 0, c: 0 }, e: { r: 3, c: 3 } }), encode_cell: (a) => 'ABCD'[a.c] + (a.r + 1) } }; xlFix({ SheetNames: ['x'], Sheets: { x: ws } }); return ws })
  expect(r.C2.z).toBe('#,##0.00'); expect(r.B2.z).toBeUndefined(); expect(r.B4.z).toBe('#,##0.00'); expect(r.D2.l.Target).toContain('reddit.com')
})
