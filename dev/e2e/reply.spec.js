// A task can answer one person's comment: the form, the pasted list, the task card and the downloads say so.
const { test, expect } = require('@playwright/test')
const H = require('./helper')
test.beforeAll(H.start); test.afterAll(H.stop)
const PL = 'https://www.reddit.com/r/diyrepairs/comments/1aa6bb6/'
test('pasted list: "Reply to u/Name" becomes a reply task for that person', async ({ page }) => {
  const errs = await H.open(page)
  const r = await page.evaluate(async (PL) => {
    ST.tab = 'brands'; ST.bid = ST.brands[0].id; ST.panel = ''; draw()
    const S = impNew({ kind: 'text', name: 'Pasted text', text: 'Task 1\nLink: ' + PL + '\nReply to u/Blue_Planter (tags u/QuietOak9):\n> u/Blue_Planter is right, and u/QuietOak9 too.\n' }); IMS = S; S.bid = ST.bid; impFree()
    const card = impCard(IMP[0], 0), before = ST.tasks.length; await doImport(); const t = ST.tasks[ST.tasks.length - 1] || {}, n = ST.tasks.find((x) => x.reply_to === 'Blue_Planter')
    return { card, added: ST.tasks.length - before, n, html: n && taskCard(n, 'drafts', numbered(ST.bid)), txt: toText(exportData(ST.bid, 'all'), { name: 'x' }), t }
  }, PL)
  expect(r.card).toContain('value="u/Blue_Planter"'); expect(r.added).toBe(1); expect(r.n.thread).toContain('1aa6bb6')
  expect(r.html).toContain('Reply to u/Blue_Planter'); expect(r.html).toContain('find their comment there and press Reply'); expect(r.html).toContain('Find their comment link')
  expect(r.txt).toContain('REPLY TO: u/Blue_Planter'); expect(r.txt).toContain('Do NOT write in the main comment box'); expect(errs).toEqual([])
})
test('the form: "Reply to someone\'s comment" asks who, and makes one task per person', async ({ page }) => {
  const errs = await H.open(page); const msgs = []; page.on('dialog', (d) => { msgs.push(d.message()); d.accept() })
  await page.evaluate(() => { ST.tab = 'brands'; ST.bid = ST.brands[0].id; const d = document.createElement('div'); d.id = 'ftest'; document.querySelectorAll('#kd').forEach((x) => x.remove()); d.innerHTML = formHtml(); document.body.prepend(d); document.getElementById('kd').value = 'reply'; scn() })
  await page.fill('#ftest #th', PL); await page.fill('#ftest .cx', 'my answer to this person'); await page.evaluate(() => addTask()); expect(msgs.join()).toContain('Say who you are replying to')
  await page.fill('#ftest .crt', 'u/Anna_1'); await page.evaluate(() => addCB()); await page.fill('#ftest .cx >> nth=1', 'my answer to another person'); await page.fill('#ftest .crt >> nth=1', '@Ben-22')
  const got = await page.evaluate(async () => { await addTask(); return ST.tasks.filter((t) => t.reply_to).map((t) => t.reply_to).sort() })
  expect(got).toEqual(['Anna_1', 'Ben-22']); expect(errs).toEqual([])
})
test('"Find their comment link" puts the comment itself in the task', async ({ page }) => {
  const errs = await H.open(page); page.on('dialog', (d) => d.accept('2'))
  const r = await page.evaluate(async () => {
    const t = ST.tasks.find((x) => x.thread); t.thread = 'https://www.reddit.com/r/tools/comments/abc123/best_saw/'; t.reply_to = 'Anna_1'; ST.v6 = true; window.asked = null
    apiCall = async (b) => { window.asked = b; return { comments: [{ id: 'c1', author: 'Anna_1', body: 'one' }, { id: 'c2', author: 'zed', body: 'no' }, { id: 'c3', author: 'anna_1', body: 'two' }] } }
    await rtoFind(t.id); return { th: t.thread, url: window.asked && window.asked.url, h: thrHtml(t) }
  })
  expect(r.url).toBe('https://www.reddit.com/r/tools/comments/abc123/'); expect(r.th).toBe('https://www.reddit.com/r/tools/comments/abc123/comment/c3/'); expect(r.h).toContain('their comment'); expect(errs).toEqual([])
})
