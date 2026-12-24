// Light refresh (44_update.sql): after the first load an admin page downloads only changed rows, and falls back to a full load when unsure.
const { test, expect } = require('@playwright/test')
const H = require('./helper')
test.beforeAll(H.start); test.afterAll(H.stop)
const setup = (answer) => `window.MOCK_RPC=Object.assign(window.MOCK_RPC||{},{rm_changes_get:(a)=>{(window.ASK=window.ASK||[]).push(a.since);return{data:(${answer})(a.since),error:null}}})`
const reads = (page, t) => page.evaluate((t) => (window.MOCK_READS || []).filter((r) => r.table === t).map((r) => r.ids), t)
async function begin(page, answer, role) {
  await page.addInitScript(setup(answer)); const errors = await H.open(page, { role }); await page.evaluate(async () => { await load(); window.MOCK_READS = []; window.ASK = [] }); return errors
}
test('downloads only the changed rows and shows edits, new rows and deletions', async ({ page }) => {
  const errors = await begin(page, `(s)=>s==null?{n:10,full:true}:window.NEXT||{n:s,full:false,tasks:[],pieces:[]}`)
  await page.evaluate(() => load()); expect(await reads(page, 'pieces')).toEqual([]); expect(await reads(page, 'tasks')).toEqual([])
  const r = await page.evaluate(async () => {
    MOCK_DB.pieces.find((p) => p.id === 'p3').body = 'Edited elsewhere'; MOCK_DB.pieces = MOCK_DB.pieces.filter((p) => p.id !== 'p2')
    MOCK_DB.pieces.push({ id: 'p9', task_id: 't2', brand_id: 'b1', kind: 'comment', sort: 1, body: 'Brand new', url: null, status: 'todo', hist: [] })
    window.NEXT = { n: 13, full: false, tasks: [], pieces: ['p2', 'p3', 'p9'] }; ST.pieces.find((p) => p.id === 'p1').body = 'local scribble'; await load()
    return { ids: ST.allP.map((p) => p.id).sort(), p3: ST.pieces.find((p) => p.id === 'p3').body, p1: ST.pieces.find((p) => p.id === 'p1').body, t2: ST.pby.t2.length, asked: ASK }
  })
  expect(r.ids).toEqual(['p1', 'p3', 'p4', 'p9']); expect(r.p3).toBe('Edited elsewhere'); expect(r.p1).not.toBe('local scribble'); expect(r.t2).toBe(2)
  expect(r.asked[r.asked.length - 1]).toBe(10); expect(await reads(page, 'pieces')).toEqual([['p2', 'p3', 'p9']])
  await page.evaluate(async () => { window.NEXT = null; await load() }); expect(await page.evaluate(() => ASK[ASK.length - 1])).toBe(13); expect(errors).toEqual([])
})
test('the result is the same as a full load', async ({ page }) => {
  await begin(page, `(s)=>s==null?{n:10,full:true}:{n:12,full:false,tasks:['t2'],pieces:['p4']}`)
  const same = await page.evaluate(async () => {
    MOCK_DB.tasks.find((t) => t.id === 't2').archived_at = new Date().toISOString(); MOCK_DB.pieces.find((p) => p.id === 'p4').status = 'live'
    await load(); const a = JSON.stringify([ST.allT, ST.allP, ST.tasks, ST.pieces, ST.trashT]); RMC = null; await load(); return a === JSON.stringify([ST.allT, ST.allP, ST.tasks, ST.pieces, ST.trashT]) })
  expect(same).toBe(true)
})
for (const [name, answer] of [['too many changes', `(s)=>({n:10,full:true})`], ['no answer', `(s)=>null`], ['a strange answer', `(s)=>s==null?{n:1,full:true}:{n:2}`]])
  test('full load on ' + name, async ({ page }) => { await begin(page, answer); await page.evaluate(() => load()); expect(await reads(page, 'pieces')).toEqual([[]]); expect(await page.evaluate(() => ST.pieces.length)).toBe(4) })
test('team members always get the normal load', async ({ page }) => { await begin(page, `(s)=>({n:10,full:false,tasks:[],pieces:[]})`, 'member'); await page.evaluate(() => load()); expect(await page.evaluate(() => (window.ASK || []).length)).toBe(0); expect((await reads(page, 'pieces')).length).toBeGreaterThan(0) })
test('background refreshes skip the slow admin tables, a normal load reads them again', async ({ page }) => {
  await begin(page, `(s)=>s==null?{n:10,full:true}:{n:10,full:false,tasks:[],pieces:[]}`)
  const inv = async (bg) => { await page.evaluate(async (bg) => { MOCK_DB.invoices = [{ id: 'i1', created_at: '2026-01-01' }]; window.MOCK_READS = []; await load(bg) }, bg); return [(await reads(page, 'invoices')).length, await page.evaluate(() => (ST.inv || []).length)] }
  expect(await inv(true)).toEqual([0, 0]); expect(await inv()).toEqual([1, 1]); expect(await inv(true)).toEqual([0, 1])
})
test('an idle page goes quiet, and the first touch brings it up to date', async ({ page }) => {
  await page.clock.install(); await page.addInitScript(setup(`(s)=>s==null?{n:10,full:true}:{n:10,full:false,tasks:[],pieces:[]}`)); await page.addInitScript(() => { window.MOCK_RPC.rm_stamp_get = () => ({ data: 10, error: null }) })
  await H.open(page, {}); await page.clock.runFor(3000)
  const during = async (min) => { await page.evaluate(() => { MOCK_LOG.length = 0; MOCK_READS = [] }); for (let i = 0; i < min; i++) await page.clock.runFor(60000)
    return page.evaluate(() => ({ stamp: MOCK_LOG.filter((x) => x.rpc === 'rm_stamp_get').length, bell: MOCK_READS.filter((x) => x.table === 'rm_alerts').length, msg: MOCK_READS.filter((x) => x.table === 'messages').length, full: MOCK_READS.filter((x) => x.table === 'pieces' && !x.ids.length).length })) }
  const a = await during(8); expect(a.stamp).toBeGreaterThanOrEqual(7); expect(a.bell).toBeGreaterThanOrEqual(3)
  await during(5); const q = await during(60); expect(q.stamp).toBeLessThanOrEqual(5); expect(q.bell).toBeLessThanOrEqual(13); expect(q.msg).toBeLessThanOrEqual(13); expect(q.full).toBe(0)
  await page.evaluate(() => { MOCK_LOG.length = 0 }); await page.mouse.move(50, 60); await page.clock.runFor(1000)
  expect(await page.evaluate(() => MOCK_LOG.filter((x) => x.rpc === 'rm_stamp_get').length)).toBe(1); expect(await page.evaluate(() => rmQuiet())).toBe(false)
})
