// Accountability partner, in the browser with a pretend Supabase (dev/mock-supabase.js). Nothing touches real data.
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

// fake database functions for the planner, working on MOCK_DB
async function setup(page) {
  await page.evaluate(() => {
    const now = Date.now(), iso = (ms) => new Date(ms).toISOString()
    MOCK_DB.brands.push({ id: 'b2', name: 'Dripify', status: 'live', access: 'team', created_at: iso(now - 9e8), archived_at: null, trashed_at: null })
    for (let i = 0; i < 4; i++) {
      MOCK_DB.tasks.push({ id: 'tp' + i, brand_id: 'b2', kind: 'post', seq: 10 + i, sub: 'sales' + (i % 2), thread: '', created_at: iso(now - (9 - i) * 864e5), archived_at: null, trashed_at: null })
      MOCK_DB.pieces.push({ id: 'pp' + i, task_id: 'tp' + i, brand_id: 'b2', kind: 'post', sort: 0, ptitle: 'Post title ' + i, body: 'Post body ' + i, url: null, status: 'todo', hist: [] })
      MOCK_DB.pieces.push({ id: 'pc' + i, task_id: 'tp' + i, brand_id: 'b2', kind: 'comment', sort: 1, body: 'Comment under post ' + i, url: null, status: 'todo', hist: [] })
      MOCK_DB.tasks.push({ id: 'tc' + i, brand_id: 'b1', kind: 'comment', seq: 20 + i, sub: 'tools', thread: 'https://www.reddit.com/r/tools/comments/q' + i + '/slug/', created_at: iso(now - (8 - i) * 864e5), archived_at: null, trashed_at: null })
      MOCK_DB.pieces.push({ id: 'cc' + i, task_id: 'tc' + i, brand_id: 'b1', kind: 'comment', sort: 0, body: 'Helpful answer ' + i, url: null, status: 'todo', hist: [] })
    }
    MOCK_DB.acc_targets = [
      { brand_id: 'b1', on: true, code: 'ACME', posts: 0, cpp_min: 1, cpp_max: 2, comments: 30, replies: 0, week_start: 1, days: [0, 1, 2, 3, 4, 5, 6], buffer: null },
      { brand_id: 'b2', on: true, code: null, posts: 12, cpp_min: 1, cpp_max: 1, comments: 0, replies: 0, week_start: 1, days: [0, 1, 2, 3, 4, 5, 6], buffer: null },
    ]
    MOCK_DB.acc_settings = []; MOCK_DB.acc_plans = []; MOCK_DB.acc_items = []; MOCK_DB.acc_history = []
    window.MOCK_RPC = {
      acc_data: () => ({ data: { now: iso(Date.now()), brands: MOCK_DB.brands, targets: MOCK_DB.acc_targets, tasks: MOCK_DB.tasks, pieces: MOCK_DB.pieces, drafts: [], profiles: MOCK_DB.profiles,
        settings: Object.fromEntries(MOCK_DB.acc_settings.map((x) => [x.k, x.v])) }, error: null }),
      acc_save: (a) => { MOCK_DB.acc_plans = [{ id: 'plan1', day: a.p_day, status: 'ready', n_items: a.p_items.length, summary: a.p_summary, built_by: 'Test Owner', snooze_until: null }]
        MOCK_DB.acc_items = a.p_items.map((x, i) => Object.assign({ id: 'it' + i, plan_id: 'plan1', day: a.p_day, status: 'planned' }, x)); return { data: 'plan1', error: null } },
      acc_push: () => { Object.assign(MOCK_DB.acc_plans[0], { status: 'pushed', pushed_at: new Date().toISOString() }); MOCK_DB.acc_items.forEach((x) => { x.status = 'pushed' }); return { data: { ok: true, new_tasks: 0 }, error: null } },
    }
  })
  await page.evaluate(() => ACU.reload()) // the app may have tried to load before this pretend data was there
}

for (const theme of ['light', 'dark']) {
  test(`targets, today's plan, the big reminder until pushed (${theme})`, async ({ page }) => {
    const errors = await open(page, theme)
    await setup(page)
    const asked = []; page.on('dialog', (d) => { asked.push(d.message()); d.accept().catch(() => {}) })
    await page.evaluate(() => { ST.tab = 'acc'; ST.bid = null; draw() })
    await expect(page.locator('#nv')).toContainText('Accountability partner')
    await expect(page.locator('#app')).toContainText('Targets now', { timeout: 10000 })
    await expect(page.locator('.acc-lights')).toContainText('Acme Tools')
    await expect(page.locator('.acc-lights')).toContainText('Dripify')
    await expect(page.locator('.acc-gs').first()).toContainText('Comments on existing threads')
    await expect(page.locator('.acc-gs').first()).toContainText('All brands')
    // not enough work ready: a loud alert says exactly what is missing
    await expect(page.locator('#app')).toContainText('Add more tasks for Acme Tools')
    // make the plan
    await page.click('#acc_plan button:has-text("Make today\'s plan")')
    await page.click('#acc_ch_go')
    await expect(page.locator('#acc_plan')).toContainText('STEP 1: NEW POST in r/sales', { timeout: 10000 })
    await expect(page.locator('#acc_plan')).toContainText('STEP 2: COMMENT on the post from item')
    await expect(page.locator('#acc_plan')).toContainText('ACME C2')
    await expect(page.locator('.acc-part').first()).toContainText('PART 1 — items 1-')
    const items = await page.evaluate(() => ACU.items.map((x) => ({ b: x.brand_id, at: x.at, parent: x.parent_pos, acc: x.account })))
    for (let i = 1; i < items.length; i++) expect(items[i].at - items[i - 1].at).toBeGreaterThanOrEqual(10 * 60000)
    expect(items.filter((x) => x.parent).every((x) => /different account from item/.test(x.acc))).toBe(true)
    // progress, act now, week by week and the past 7 days
    await expect(page.locator('#app')).toContainText("Today's progress")
    await expect(page.locator('.acc-act')).toContainText("Push today's work")
    await expect(page.locator('#app')).toContainText('Week by week')
    await expect(page.locator('#app')).toContainText('Past 7 days')
    await expect(page.locator('#app')).toContainText('this week')
    // the Text download works
    await page.evaluate(() => { window.fsave = (name, data) => { window.SAVED = { name, data } } })
    await page.click('#acc_plan button:has-text("Text")')
    const saved = await page.evaluate(() => window.SAVED)
    expect(saved.name).toMatch(/^todays-work-\d{4}-\d{2}-\d{2}\.txt$/)
    expect(saved.data).toMatch(/PART 1 — items 1-\d+\. 17-20 min gap between each publication\./)
    await page.click('#acc_plan button:has-text("Word")')
    expect(await page.evaluate(() => window.SAVED.name)).toMatch(/\.doc$/)
    // the big reminder on another page, until pushed; a snooze hides it for an hour, then it comes back
    await page.evaluate(() => { ST.tab = 'brands'; draw() })
    await expect(page.locator('#acc_pop')).toContainText("Today's work is ready:")
    await page.click('#acc_pop button:has-text("Snooze 1 hour")')
    await expect(page.locator('#acc_pop')).toHaveCount(0)
    await page.evaluate(() => { ACU.plan.snooze_until = new Date(Date.now() - 1000).toISOString(); ACU.popup() })
    await expect(page.locator('#acc_pop')).toBeVisible()
    await page.click('#acc_pop button:has-text("I\'ve pushed today\'s work")')
    await expect(page.locator('#acc_pop')).toHaveCount(0)
    expect(await page.evaluate(() => MOCK_LOG.some((x) => x.rpc === 'acc_push'))).toBe(true)
    expect(asked.some((m) => /Push today's work to the team\?/.test(m))).toBe(true)
    // the brand page box
    await page.evaluate(() => { ST.tab = 'brands'; ST.bid = 'b1'; draw() })
    await expect(page.locator('.acc-box')).toContainText('Accountability')
    await expect(page.locator('.acc-box')).toContainText('Comments on existing threads')
    expect(errors).toEqual([])
  })
}

test('Tell the planner, set targets, and the assistant knows the planner', async ({ page }) => {
  const errors = await open(page)
  await setup(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(() => { ST.tab = 'acc'; draw() })
  await expect(page.locator('#app')).toContainText('Tell the planner', { timeout: 10000 })
  await page.fill('#acc_rule', 'skip Dripify today')
  await page.click('.cb:has(#acc_rule) button.p')
  const up = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_settings' && x.op === 'upsert').pop().payload)
  expect(up.k).toBe('rules'); expect(up.v[0].kind).toBe('skip'); expect(up.v[0].brand_id).toBe('b2')
  // targets editor saves
  await page.evaluate(() => ACU.editT('b1'))
  await page.fill('#acct_comments', '18'); await page.click('#acc_tg button.p')
  const t = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets' && x.op === 'upsert').pop().payload)
  expect(t.comments).toBe(18); expect(t.brand_id).toBe('b1'); expect(t.code).toBe('ACME')
  // the assistant's built-in planner sends these requests to the Accountability partner
  const picks = await page.evaluate(() => ["what's left this week?", "make today's plan", "push today's work", 'tell the planner: start at 10:00'].map((q) => { for (const f of VIKO.plans) { const p = f(q); if (p) return p.tool } return null }))
  expect(picks).toEqual(['acc_left', 'acc_make_plan', 'acc_push', 'acc_tell'])
  const left = await page.evaluate(() => VIKO.run('acc_left', {}))
  expect(left.done).toMatch(/Acme Tools/)
  expect(errors).toEqual([])
})

test('a team member does not get the section or the reminder', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => { me.role = 'member'; draw() })
  expect(await page.evaluate(() => ACU.view())).toMatch(/Only admins and managers/)
  await page.evaluate(() => ACU.popup())
  await expect(page.locator('#acc_pop')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('phone screen: the section, the plan, the pop-up and the brand box fit and work', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await open(page)
  await setup(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(() => { ST.tab = 'acc'; ST.bid = null; draw() })
  await expect(page.locator('#app')).toContainText('Targets now', { timeout: 10000 })
  await page.click('#acc_plan button:has-text("Make today\'s plan")')
  await page.click('#acc_ch_go')
  await expect(page.locator('#acc_plan')).toContainText('STEP 1: NEW POST', { timeout: 10000 })
  // nothing in the section is wider than the phone (tables scroll inside their own box)
  const wide = await page.evaluate(() => [...document.querySelectorAll('#app .acc-lights, #app .acc-gs, #app .acc-it, #app .acc-push, #app .acc-act, #app .acc-g-card')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 2).map((e) => e.className))
  expect(wide).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true)
  // buttons are big enough to tap
  const small = await page.evaluate(() => [...document.querySelectorAll('#acc_plan .acc-btns button')].slice(0, 5).filter((b) => b.getBoundingClientRect().height < 28).length)
  expect(small).toBe(0)
  await page.evaluate(() => { ST.tab = 'brands'; draw() })
  await expect(page.locator('#acc_pop')).toBeVisible()
  const box = await page.locator('#acc_pop .acc-pop-in').boundingBox()
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390)
  await page.click('#acc_pop button:has-text("Snooze 1 hour")')
  await page.evaluate(() => { ST.bid = 'b1'; draw() })
  await expect(page.locator('.acc-box')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true)
  expect(errors).toEqual([])
})

test('weekly reports: target vs live with links, downloads as Text, Word and Excel', async ({ page }) => {
  const errors = await open(page)
  await setup(page)
  await page.evaluate(() => { const n = new Date().toISOString(); ['cc0', 'cc1'].forEach((id) => Object.assign(MOCK_DB.pieces.find((p) => p.id === id), { url: 'https://www.reddit.com/r/tools/comments/' + id + '/x/c' + id + '/', status: 'live', published_at: n })); return refresh() })
  await page.evaluate(() => { ST.tab = 'acc'; ST.bid = null; draw() })
  await expect(page.locator('#acc_rep')).toContainText('Weekly reports', { timeout: 10000 })
  await expect(page.locator('#acc_rep')).toContainText('Acme Tools')
  await expect(page.locator('#acc_rep')).toContainText(/[2-4] live of 30/)
  await page.evaluate(() => { window.fsave = (name, data) => { window.SAVED = { name, data } }; XLSX.writeFile = (wb, name) => { window.SAVED = { name, sheets: wb.SheetNames } } })
  await page.click('#acc_rep button:has-text("Text")')
  let s = await page.evaluate(() => window.SAVED)
  expect(s.name).toMatch(/^weekly-report-all-brands-\d{4}-\d{2}-\d{2}\.txt$/)
  expect(s.data).toMatch(/WEEKLY REPORT — \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2} \(Monday to Sunday\)/)
  expect(s.data).toContain('https://www.reddit.com/r/tools/comments/cc0/x/ccc0/')
  await page.click('#acc_rep button:has-text("Word")')
  expect(await page.evaluate(() => window.SAVED.name)).toMatch(/\.doc$/)
  await page.click('#acc_rep button:has-text("Excel")')
  s = await page.evaluate(() => window.SAVED)
  expect(s.name).toMatch(/\.xlsx$/); expect(s.sheets).toEqual(['Summary', 'Links'])
  // one brand, last week
  await page.selectOption('#acc_rep select >> nth=1', 'b1')
  await page.click('#acc_rep button:has-text("Text")')
  expect(await page.evaluate(() => window.SAVED.name)).toMatch(/^weekly-report-Acme-Tools-/)
  // the assistant opens it
  expect(await page.evaluate(() => { for (const f of VIKO.plans) { const p = f('weekly report for last week'); if (p) return p.tool } })).toBe('acc_week_report')
  expect(errors).toEqual([])
})

test('plan options: arrange, edit the text, dismiss, trash and make a new one; monthly targets', async ({ page }) => {
  const errors = await open(page)
  await setup(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(() => { ST.tab = 'acc'; ST.bid = null; draw() })
  await page.click('#acc_plan button:has-text("Make today\'s plan")')
  await page.click('#acc_ch_go')
  await expect(page.locator('#acc_plan')).toContainText('STEP 1: NEW POST', { timeout: 10000 })
  // arrange: posts first, then grouped by brand; a post keeps its comments after it
  await page.selectOption('#acc_arr', 'posts')
  let its = await page.evaluate(() => ACU.items.map((x) => ({ t: x.type, pos: x.pos, par: x.parent_pos, b: x.brand_id })))
  expect(its[0].t).toBe('post')
  for (const x of its) if (x.par) expect(its.find((y) => y.pos === x.par).pos).toBeLessThan(x.pos)
  await page.selectOption('#acc_arr', 'brand')
  its = await page.evaluate(() => ACU.items.map((x) => x.brand_id))
  expect(its.join(',')).toMatch(/^(b1,)*(b2,?)*$|^(b2,)*(b1,?)*$/)
  // edit an item's text
  await page.locator('.acc-it').first().locator('.acc-more summary').click()
  await page.locator('.acc-it').first().locator('button:has-text("Edit text")').click()
  await page.fill('#acce_body', 'New text from the owner')
  await page.click('.acc-ed button:has-text("Save")')
  expect(await page.evaluate(() => ACU.items[0].body)).toBe('New text from the owner')
  expect(await page.evaluate(() => MOCK_LOG.some((x) => x.table === 'pieces' || JSON.stringify(x).includes('New text from the owner')))).toBe(true)
  // dismiss: no reminder today
  await page.locator('.acc-mnu summary').click()
  await page.click('button:has-text("Dismiss today\'s plan")')
  await expect(page.locator('#acc_plan')).toContainText('You dismissed today')
  expect(await page.evaluate(() => MOCK_DB.acc_plans[0].status)).toBe('closed')
  // trash and make a new one
  await page.locator('.acc-mnu summary').click()
  await page.click('button:has-text("Trash this plan and make a new one")')
  await expect(page.locator('#acc_plan')).toContainText('STEP 1: NEW POST', { timeout: 10000 })
  expect(await page.evaluate(() => ACU.plan && ACU.plan.status)).toBe('ready')
  // monthly target in the editor
  await page.evaluate(() => { ACU.tg = 'b1'; draw() })
  await page.selectOption('#acct_period', 'month')
  await expect(page.locator('#acc_tg')).toContainText('The work a month')
  await page.click('#acc_tg button:has-text("Save targets")')
  expect(await page.evaluate(() => MOCK_LOG.some((x) => JSON.stringify(x).includes('"period":"month"')))).toBe(true)
  expect(errors).toEqual([])
})

test('client page: weekly report with the plan target and downloads', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8') }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.addInitScript(() => {
    const d = (n) => new Date(Date.now() - n * 36e5).toISOString()
    window.MOCK_RPC = {
      client_report: { brand: 'Acme Tools', items: [
        { kind: 'post', at: d(1), url: 'https://www.reddit.com/r/tools/comments/a1/x/', post_url: 'https://www.reddit.com/r/tools/comments/a1/x/', score: 5, replies: 2 },
        { kind: 'comment', at: d(2), url: 'https://www.reddit.com/r/tools/comments/a2/y/c1/', post_url: 'https://www.reddit.com/r/tools/comments/a2/y/', score: 1, replies: 0 }] },
      client_targets: { brand_id: 'x', period: 'week', posts: 1, cpp_min: 0, cpp_max: 0, comments: 3, replies: 0, days: [0, 1, 2, 3, 4, 5, 6] },
    }
  })
  await page.goto(base + '/index.html#client=tok123')
  await expect(page.locator('#acc_cw')).toContainText('Weekly report', { timeout: 15000 })
  await expect(page.locator('#acc_cw')).toContainText('against the plan')
  await expect(page.locator('#acc_cw')).toContainText('2 / 4')
  await page.evaluate(() => { window.fsave = (name, data) => { window.SAVED = { name, data } } })
  await page.click('#acc_cw button:has-text("Text")')
  const saved = await page.evaluate(() => window.SAVED)
  expect(saved.name).toMatch(/^weekly-report-Acme-Tools-\d{4}-\d{2}-\d{2}\.txt$/)
  expect(saved.data).toContain('reddit.com/r/tools/comments/a1')
  expect(saved.data).not.toMatch(/buffer/i); expect(saved.data).toContain('Acme Tools: 2 live of 4')
  expect(errors).toEqual([])
})

test('the assistant sets targets and arranges the plan, only after Confirm', async ({ page }) => {
  const errors = await open(page)
  await setup(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(() => { ST.tab = 'acc'; draw() })
  await expect(page.locator('#app')).toContainText('Tell the planner', { timeout: 10000 })
  // plain words go to the right actions
  const picks = await page.evaluate(() => ['set Dripify target to 20 comments a month', 'arrange the plan posts first', 'put Acme Tools first in the plan'].map((q) => { for (const f of VIKO.plans) { const p = f(q); if (p) return p } return null }))
  expect(picks[0]).toEqual({ tool: 'acc_set_target', args: { brand: 'Dripify', request: 'set Dripify target to 20 comments a month' } })
  expect(picks[1].tool).toBe('acc_arrange'); expect(picks[1].args.how).toBe('posts')
  expect(picks[2].tool).toBe('acc_arrange'); expect(picks[2].args.brand_first).toBe('Acme Tools')
  // Cancel: nothing is saved
  const before = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets').length)
  let run = page.evaluate(() => VIKO.run('acc_set_target', { brand: 'Dripify', request: '20 comments a month' }))
  await expect(page.locator('.botact').last()).toBeVisible()
  await expect(page.locator('body')).toContainText("set Dripify's targets to: 12 new posts with 1 comment under each, 20 comments on existing threads a month (now: 12 new posts with 1 comment under each a week)")
  await page.locator('.botact').last().locator('button:has-text("Cancel")').click()
  expect((await run).cancelled).toBe(true)
  expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets').length)).toBe(before)
  // Confirm: saved as asked, other numbers kept
  run = page.evaluate(() => VIKO.run('acc_set_target', { brand: 'Dripify', request: '20 comments a month' }))
  await page.locator('.botact').last().locator('button:has-text("Confirm")').click()
  expect((await run).done).toMatch(/Saved\. Dripify/)
  const t = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets' && x.op === 'upsert').pop().payload)
  expect([t.brand_id, t.period, t.comments, t.posts]).toEqual(['b2', 'month', 20, 12])
  // arrange: make a plan, then Acme Tools first after Confirm
  await page.click('#acc_plan button:has-text("Make today\'s plan")')
  await page.locator('#acc_ch_go').dispatchEvent('click') // the open chat covers this corner
  await expect(page.locator('#acc_plan')).toContainText('STEP 1', { timeout: 10000 })
  run = page.evaluate(() => VIKO.run('acc_arrange', { how: 'posts', brand_first: 'Acme Tools' }))
  await page.locator('.botact').last().locator('button:has-text("Confirm")').click()
  expect((await run).done).toMatch(/Posts first, Acme Tools first/)
  const order = await page.evaluate(() => ACU.items.map((x) => x.brand_id))
  expect(order[0]).toBe('b1')
  expect(errors).toEqual([])
})

test('target editor: clear sections, day buttons, problems shown next to the field, Saving… feedback', async ({ browser }) => {
  for (const [theme, w] of [['light', 1280], ['dark', 1280], ['light', 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } }), page = await ctx.newPage()
    const errors = await open(page, theme)
    await setup(page)
    await page.evaluate(() => { ST.tab = 'acc'; draw(); ACU.editT('b1') })
    await expect(page.locator('#acc_tg .acc-sec')).toHaveCount(4)
    // every working day is a big tap target
    const box = await page.locator('#acc_tg .acc-chip span').first().boundingBox(); expect(box.height).toBeGreaterThanOrEqual(44)
    if (process.env.SHOTS) await page.locator('#acc_tg').screenshot({ path: path.join(process.env.SHOTS, 'targets-' + theme + '-' + w + '.png') })
    if (theme === 'light' && w === 1280) {
      // untick every day and set at most below at least: nothing is saved, both problems show beside their fields
      await page.evaluate(() => document.querySelectorAll('#acc_tg .acc-chip input').forEach((x) => { x.checked = false }))
      await page.fill('#acct_cpp_min', '3'); await page.fill('#acct_cpp_max', '1')
      const before = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets').length)
      await page.click('#acct_save')
      await expect(page.locator('#acct_days_err')).toBeVisible(); await expect(page.locator('#acct_cpp_err')).toBeVisible()
      expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets').length)).toBe(before)
      expect(await page.inputValue('#acct_cpp_min')).toBe('3')
      // fix them: it saves
      await page.locator('#acc_tg .acc-chip').first().click(); await page.fill('#acct_cpp_max', '4')
      await page.click('#acct_save')
      const t = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_targets' && x.op === 'upsert').pop().payload)
      expect(t.days).toEqual([1]); expect(t.cpp_min).toBe(3); expect(t.cpp_max).toBe(4)
    }
    expect(errors).toEqual([])
    await ctx.close()
  }
})

test('planner settings: clear sections, problems shown next to the field, saves', async ({ browser }) => {
  for (const [theme, w] of [['light', 1280], ['dark', 1280], ['light', 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } }), page = await ctx.newPage()
    const errors = await open(page, theme)
    await setup(page)
    page.on('dialog', (d) => d.accept().catch(() => {}))
    await page.evaluate(() => { ST.tab = 'acc'; ACU.setOpen = true; draw() })
    await expect(page.locator('#acc_set .acc-sec')).toHaveCount(5, { timeout: 10000 })
    if (process.env.SHOTS) await page.locator('#acc_set').screenshot({ path: path.join(process.env.SHOTS, 'settings-' + theme + '-' + w + '.png') })
    if (theme === 'light' && w === 1280) {
      await page.fill('#accs_gap_min', '25'); await page.fill('#accs_gap_max', '20')
      const before = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_settings').length)
      await page.click('#accs_save')
      await expect(page.locator('#accs_gap_err')).toBeVisible()
      expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_settings').length)).toBe(before)
      await page.fill('#accs_gap_max', '30'); await page.click('#accs_client_targets + .acc-knob')
      await page.click('#accs_save')
      await expect.poll(() => page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_settings' && x.op === 'upsert').length)).toBeGreaterThan(before)
      const up = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_settings' && x.op === 'upsert').pop().payload)
      const v = {}; up.forEach((r) => { v[r.k] = r.v }); expect(v.gap_min).toBe(25); expect(v.gap_max).toBe(30); expect(v.client_targets).toBe(false)
    }
    expect(errors).toEqual([])
    await ctx.close()
  }
})

test('plan items read as Reddit steps on screen; Swap saves only real columns', async ({ page }) => {
  const errors = await open(page)
  await setup(page)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(() => { ST.tab = 'acc'; ST.bid = null; draw() })
  await page.click('#acc_plan button:has-text("Make today\'s plan")')
  await page.click('#acc_ch_go')
  await expect(page.locator('#acc_plan')).toContainText('Choose the post type: Text', { timeout: 10000 })
  await expect(page.locator('#acc_plan')).toContainText('Title (put this in the Title box):')
  await expect(page.locator('#acc_plan')).toContainText('Also leave this remark to that profile:')
  // swap a comment for another one of the same brand: the new row has no text-only fields
  const bid = await page.evaluate(() => { const it = ACU.items.find((x) => x.type === 'comment'); const D = ACU.data, iso = new Date(Date.now() - 864e5).toISOString()
    D.tasks.push({ id: 'tx9', brand_id: it.brand_id, kind: 'comment', seq: 99, sub: 'extra', thread: 'https://www.reddit.com/r/extra/comments/z9/slug/', created_at: iso, archived_at: null, trashed_at: null })
    D.pieces.push({ id: 'px9', task_id: 'tx9', brand_id: it.brand_id, kind: 'comment', sort: 0, body: 'see [our page](https://ex.com/p)', links: [], att: ['image/jpeg'], url: null, status: 'todo' })
    return it.id })
  const before = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_items' && x.op === 'insert').length)
  await page.locator('#acc_plan .acc-it[data-id="' + bid + '"] .acc-more summary').click()
  await page.locator('#acc_plan .acc-it[data-id="' + bid + '"] button:has-text("Swap")').click()
  await expect.poll(() => page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_items' && x.op === 'insert').length)).toBeGreaterThan(before)
  const rows = await page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'acc_items' && x.op === 'insert').pop().payload)
  ;[].concat(rows).forEach((r) => { expect(r.brand_name).toBeUndefined(); expect(r.media).toEqual({ img: 1 }) })
  await expect(page.locator('#acc_plan')).toContainText('Put this link on the words "our page" in the comment')
  await expect(page.locator('#acc_plan')).toContainText('image button in the comment box')
  expect(errors).toEqual([])
})

test('Find duplicates in drafts: two different comments aimed at the same Reddit post count as duplicates; the newest is kept', async ({ page }) => {
  const errors = await open(page)
  let msg = ''
  page.on('dialog', (d) => { msg = d.message(); d.accept().catch(() => {}) })
  await page.evaluate(() => {
    const iso = (h) => new Date(Date.now() - h * 36e5).toISOString(), T = 'https://www.reddit.com/r/tools/comments/abc123/best_drill/'
    MOCK_DB.tasks.push({ id: 'dA', brand_id: 'b1', kind: 'comment', seq: 501, sub: 'tools', thread: T, created_at: iso(5), archived_at: null, trashed_at: null })
    MOCK_DB.tasks.push({ id: 'dB', brand_id: 'b1', kind: 'comment', seq: 502, sub: 'tools', thread: T + '?utm=x', created_at: iso(1), archived_at: null, trashed_at: null })
    MOCK_DB.tasks.push({ id: 'dC', brand_id: 'b1', kind: 'comment', seq: 503, sub: 'tools', thread: T + 'kx9z2p1/', created_at: iso(2), archived_at: null, trashed_at: null })
    MOCK_DB.pieces.push({ id: 'qA', task_id: 'dA', brand_id: 'b1', kind: 'comment', sort: 0, body: 'Older comment with its own words about drills', url: null, status: 'todo', hist: [] })
    MOCK_DB.pieces.push({ id: 'qB', task_id: 'dB', brand_id: 'b1', kind: 'comment', sort: 0, body: 'A different newer comment on the very same post', url: null, status: 'todo', hist: [] })
    MOCK_DB.pieces.push({ id: 'qC', task_id: 'dC', brand_id: 'b1', kind: 'comment', sort: 0, body: 'A reply to one comment there is its own target', url: null, status: 'todo', hist: [] })
  })
  await page.evaluate(async () => { await load(); ST.bid = 'b1'; draw() })
  await page.evaluate(() => { const o = updTasks; window.__trashed = []; updTasks = async (ids, p) => { if (p && p.trashed_at) window.__trashed.push(...ids); return o(ids, p) } })
  await page.evaluate(() => dupScan())
  await expect.poll(() => msg).toContain('aimed at the same Reddit post')
  await expect.poll(() => page.evaluate(() => MOCK_LOG.filter((x) => x.table === 'tasks' && x.op === 'update' && x.payload && x.payload.trashed_at).length)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.__trashed)).toEqual(['dA', 't2'])
  expect(errors).toEqual([])
})

test('make today\'s plan with choices; the Today box; remove and undo (light, dark, phone)', async ({ browser }) => {
  for (const [theme, w] of [['light', 1280], ['dark', 1280], ['light', 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } }), page = await ctx.newPage()
    const errors = await open(page, theme)
    await setup(page)
    page.on('dialog', (d) => d.accept().catch(() => {}))
    // the Today box on the overview
    await page.evaluate(() => { ST.tab = 'overview'; ST.bid = null; draw() })
    await expect(page.locator('.acc-today')).toContainText('What needs you today', { timeout: 10000 })
    // the chooser: only comments on existing threads, max 2 per brand
    await page.evaluate(() => { ST.tab = 'acc'; draw() })
    await page.locator('#acc_plan button:has-text("Make today\'s plan")').first().click()
    await expect(page.locator('#acc_ch')).toBeVisible({ timeout: 10000 })
    if (process.env.SHOTS) await page.locator('#acc_ch').screenshot({ path: path.join(process.env.SHOTS, 'choices-' + theme + '-' + w + '.png') })
    for (const k of ['post', 'post_comment', 'reply']) await page.locator('#acc_ch input[name="acc_cht"][value="' + k + '"] + span').click()
    await page.fill('#acc_ch_maxb', '2')
    await page.click('#acc_ch_go')
    await expect.poll(() => page.evaluate(() => ACU.items.length), { timeout: 10000 }).toBeGreaterThan(0)
    const types = await page.evaluate(() => [...new Set(ACU.items.map((x) => x.type))])
    expect(types).toEqual(['comment'])
    expect(await page.evaluate(() => Math.max(...Object.values(ACU.items.reduce((a, x) => { a[x.brand_id] = (a[x.brand_id] || 0) + 1; return a }, {}))))).toBeLessThanOrEqual(2)
    await expect(page.locator('#acc_plan .acc-left')).toContainText('Made with your choices')
    // remove an item, then undo
    const n = await page.evaluate(() => ACU.items.length), id = await page.evaluate(() => ACU.items[0].id)
    await page.locator('#acc_plan .acc-it[data-id="' + id + '"] .acc-more summary').click(); await page.locator('#acc_plan .acc-it[data-id="' + id + '"] button:has-text("Remove")').click()
    await expect.poll(() => page.evaluate(() => ACU.items.length)).toBe(n - 1)
    await page.click('#acc_undo button:has-text("Undo")')
    await expect.poll(() => page.evaluate(() => ACU.items.length)).toBe(n)
    // paste-a-link box on each open item, and part hand-off
    await expect(page.locator('#acc_plan .acc-link input').first()).toBeVisible()
    await expect(page.locator('#acc_plan .acc-partb select').first()).toBeVisible()
    if (process.env.SHOTS) await page.locator('#acc_plan').screenshot({ path: path.join(process.env.SHOTS, 'plan-' + theme + '-' + w + '.png') })
    expect(errors).toEqual([])
    await ctx.close()
  }
})

test('Open Reddit links: tick, select all, clear, and the task/PDF bar', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => { ST.tab = 'rsearch'; const r = RS(); r.mode = 'links'; const L = LK(); L.res = [
    { url: 'https://www.reddit.com/r/a/comments/abc/t/', full: 'https://www.reddit.com/r/a/comments/abc/t/', kind: 'post', s: 'live', post: { title: 'One', subreddit: 'a', score: 3, num_comments: 1 } },
    { url: 'https://www.reddit.com/r/b/comments/def/u/kx1/', full: 'https://www.reddit.com/r/b/comments/def/comment/kx1/', kind: 'comment', s: 'live', post: { title: 'Two', subreddit: 'b' }, comment: { body: 'hi' } }]; draw() })
  const bar = page.locator('.srbar')
  if (!(await bar.count())) test.skip(true, 'links tab not shown in this mode')
  await expect(bar).toContainText('0 of 2 ticked')
  await bar.locator('button:has-text("Select all")').click()
  await expect(page.locator('.srbar')).toContainText('2 of 2 ticked')
  await page.locator('.srbar button:has-text("Clear")').click()
  await expect(page.locator('.srbar')).toContainText('0 of 2 ticked')
  expect(await page.evaluate(() => fullLink('https://old.reddit.com/r/b/comments/def/u/kx1/?utm_source=x'))).toBe('https://www.reddit.com/r/b/comments/def/comment/kx1/')
  expect(errors).toEqual([])
})

test('Undo after Remove keeps every comment with its own post; hiding a section is remembered; one button for each job', async ({ page }) => {
  const errors = await open(page); await setup(page); page.on('dialog', (d) => d.accept().catch(() => {}))
  await page.evaluate(async () => { ST.tab = 'acc'; draw(); await ACU.reload(); await ACU.make() })
  await expect(page.locator('#acc_plan')).toContainText('STEP 1', { timeout: 10000 })
  const pairs = () => page.evaluate(() => ACU.items.filter((x) => x.parent_pos).map((x) => x.piece_id.replace('pc', '') + '>' + String((ACU.items.find((y) => y.pos === x.parent_pos) || {}).piece_id).replace('pp', '')).sort())
  const before = await pairs(); expect(before.length).toBeGreaterThan(1); before.forEach((x) => expect(x.split('>')[0]).toBe(x.split('>')[1]))
  await page.evaluate(() => ACU.rm(ACU.items.find((x) => x.type === 'post').id)); expect((await pairs()).length).toBe(before.length - 1)
  await page.click('#acc_undo button:has-text("Undo")'); await expect.poll(pairs).toEqual(before)
  // the first item can not be dragged under a wrong post, and a comment never goes above its post
  await page.evaluate(async () => { const k = ACU.items.find((x) => x.parent_pos); for (let i = 0; i < 9; i++) await ACU.mvUp(k.id) }); expect(await pairs()).toEqual(before)
  expect(await page.evaluate(() => ACU.items.every((x) => !x.parent_pos || x.parent_pos < x.pos))).toBe(true)
  for (const [box, txt] of [['#app', 'Make another plan for today'], ['#app', 'Check now']]) expect(await page.locator(box + ' button:has-text("' + txt + '")').count()).toBeLessThanOrEqual(1)
  // hidden stays hidden when the numbers change
  const card = page.locator('#app > .cb, #app .cb').filter({ hasText: "Today's progress" }).first(); await card.locator('.acc-foldb').click()
  await page.evaluate(() => { const it = ACU.items.find((x) => x.type === 'comment'), p = ACU.data.pieces.find((x) => x.id === it.piece_id); Object.assign(p, { url: 'https://www.reddit.com/r/tools/comments/q1/comment/zz1/', status: 'live' }); draw() })
  await expect(card).toHaveClass(/acc-folded/)
  expect(await page.locator('.acc-past button').count()).toBe(1) // Past plans: only its own Show/Hide
  expect(errors).toEqual([])
})
test('Make another plan for today: finds the rest of the ready work, as its own plan, with times still to come', async ({ page }) => {
  await open(page); await setup(page); const said = []; page.on('dialog', (d) => { said.push(d.message()); d.accept().catch(() => {}) })
  await page.evaluate(async () => { for (let i = 10; i < 40; i++) { MOCK_DB.tasks.push({ id: 'tc' + i, brand_id: 'b1', kind: 'comment', seq: 20 + i, sub: 'tools', thread: 'https://www.reddit.com/r/tools/comments/q' + i + '/slug/', created_at: new Date().toISOString(), archived_at: null, trashed_at: null }); MOCK_DB.pieces.push({ id: 'cc' + i, task_id: 'tc' + i, brand_id: 'b1', kind: 'comment', sort: 0, body: 'Answer ' + i, url: null, status: 'todo', hist: [] }) } ST.tab = 'acc'; draw(); await ACU.reload(); await ACU.make() })
  const n = await page.evaluate(() => ACU.items.length); await page.evaluate(() => ACU.nextBatch())
  const r = await page.evaluate(() => ({ n: ACU.items.length, ids: ACU.items.map((x) => x.piece_id), b: ACU.items.map((x) => x.batch || 1), at: ACU.items.map((x) => x.at), now: Date.now() }))
  expect(said.filter((x) => /no more ready work/.test(x))).toEqual([]); expect(r.n).toBeGreaterThan(n); expect(new Set(r.ids).size).toBe(r.n)
  expect(r.b.slice(0, n).every((x) => x === 1) && r.b.slice(n).every((x) => x === 2)).toBe(true); expect(r.at[n]).toBeGreaterThan(r.now)
  // Swap in the second plan stays in the second plan
  await page.evaluate(async () => { MOCK_DB.tasks.push({ id: 'tsw', brand_id: 'b1', kind: 'comment', seq: 99, sub: 'tools', thread: 'https://www.reddit.com/r/tools/comments/qsw/slug/', created_at: new Date().toISOString(), archived_at: null, trashed_at: null }); MOCK_DB.pieces.push({ id: 'csw', task_id: 'tsw', brand_id: 'b1', kind: 'comment', sort: 0, body: 'Swap answer', url: null, status: 'todo', hist: [] }); await ACU.reload(); const it = ACU.items.find((x) => x.batch === 2 && x.type === 'comment' && x.brand_id === 'b1'); window.NB = ACU.items.filter((x) => x.batch === 2).length; window.OLD = it.piece_id; await ACU.swap(it.id) })
  expect(await page.evaluate(() => [ACU.items.some((x) => x.piece_id === OLD), ACU.items.filter((x) => x.batch === 2).length === NB])).toEqual([false, true])
})

test('a failed first load says so, offers Try again, and heals by itself', async ({ page }) => {
  await open(page); await setup(page)
  await page.evaluate(async () => { window.GOOD = MOCK_RPC.acc_data; MOCK_RPC.acc_data = () => ({ data: null, error: { message: 'Failed to fetch' } }); await ACU.reload(); ST.tab = 'overview'; ST.bid = null; draw() })
  const box = page.locator('.acc-today')
  await expect(box).toContainText('Failed to fetch'); await expect(box).not.toContainText('loading'); await expect(box.locator('button:has-text("Try again")')).toBeVisible()
  await page.evaluate(() => { MOCK_RPC.acc_data = GOOD }); await box.locator('button:has-text("Try again")').click(); await expect(box).toContainText('What needs you today')
  // nobody presses anything: opening the page a little later loads again
  await page.evaluate(async () => { MOCK_RPC.acc_data = () => ({ data: null, error: { message: 'Failed to fetch' } }); await ACU.reload(); MOCK_RPC.acc_data = GOOD; const n = Date.now; Date.now = () => n() + 20000; ST.tab = 'acc'; draw() })
  await expect(page.locator('#acc_plan')).toBeVisible()
})
