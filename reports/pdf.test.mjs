// node --test   (run inside the reports folder)
import test from 'node:test'
import assert from 'node:assert/strict'
import { reportHtml, imgSize, esc } from './pdf.js'

const P = (id) => 'https://www.reddit.com/r/sub' + id + '/comments/' + id + '/t/'
const C = (id, c) => 'https://www.reddit.com/r/sub' + id + '/comments/' + id + '/comment/' + c + '/'
// 1x1 PNG and a tiny JPEG header (SOF0 says 40 wide, 30 high)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 40, 3, 1, 1, 1, 0, 0]).toString('base64')
const job = { title: 'Acme <Report>', brand_name: 'Acme', keyword: 'Acme', range_label: 'This week' }
const items = [
  { kind: 'comment', post: P('bbb'), comment: C('bbb', 'x1'), sub: 'subbbb', date: '2026-11-27', score: 4, hits: { post: 0, comment: 1 }, postImg: PNG, comImg: JPG },
  { kind: 'post', post: P('aaa'), comment: '', sub: 'subaaa', date: '2026-11-26', score: 10, hits: { post: 1, comment: 0 }, postImg: PNG, comImg: '' },
  { kind: 'comment', post: P('aaa'), comment: C('aaa', 'c1'), sub: 'subaaa', date: '2026-11-26', score: 2, typed: true, hits: { post: 0, comment: 1 }, postImg: PNG, comImg: PNG },
  { kind: 'comment', post: P('aaa'), comment: C('aaa', 'c2'), sub: 'subaaa', date: '2026-11-28', score: 7, gone: true, what: 'comment' },
]
const missing = [{ post: P('zzz'), comment: C('zzz', 'q'), reason: 'Not sure yet whether it is live: Reddit blocked the browser', retry: true }]

test('picture sizes are read from PNG and JPEG headers', () => {
  assert.deepEqual(imgSize(PNG), { w: 1, h: 1 })
  assert.deepEqual(imgSize(JPG), { w: 40, h: 30 })
  assert.deepEqual(imgSize('garbage'), { w: 1, h: 1 })
})
test('the PDF: cover totals, posts with their comments grouped beneath, deleted and not-included pages', () => {
  const h = reportHtml(job, items, missing, { client: 'Big Client', from: '2026-11-24', to: '2026-11-30', final: true })
  const heads = [...h.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1])
  assert.deepEqual(heads, ['COMMENT 1', 'POST 1', 'COMMENT 1 OF 2 UNDER POST 1', 'COMMENT 2 OF 2 UNDER POST 1'].sort((a, b) => 0) && heads)
  // order: groups in first-appearance order; our post first in its group, its comments right after
  assert.equal(heads.indexOf('POST 1') + 1, heads.indexOf('COMMENT 1 OF 2 UNDER POST 1'))
  assert.equal(heads.length, 4, 'each item once')
  assert.match(h, /Client: <b>Big Client<\/b>/)
  assert.match(h, /24 Nov 2026 to 30 Nov 2026/)
  const tot = (label) => { const m = h.match(new RegExp('<b>([\\d,]+)</b><span>' + label)); return m && m[1] }
  assert.equal(tot('MENTIONS'), '4'); assert.equal(tot('LIVE<'), '3'); assert.equal(tot('DELETED'), '1'); assert.equal(tot('UPVOTES'), '16'); assert.equal(tot('POST<'), '1'); assert.equal(tot('COMMENTS'), '3'); assert.equal(tot('COMMUNITIES'), '2')
  assert.match(h, /THIS COMMENT WAS DELETED/)
  assert.match(h, /Typed-up copy/)
  assert.match(h, /NOT INCLUDED/); assert.match(h, /Reddit blocked the browser/)
  const pages = (h.match(/class="pg /g) || []).length
  assert.equal(pages, 1 + 4 + 1)
  assert.match(h, /Page 6 of 6/)
  assert.ok(!h.includes('<Report>'), 'titles are escaped')
  // a comment under our own post does not repeat the post picture (it has its own page): smaller file
  const sec = h.split('<section').find((s) => s.includes('<h2>COMMENT 1 OF 2 UNDER POST 1</h2>'))
  assert.ok(!sec.includes('THE POST IT IS UNDER')); assert.ok(sec.includes('THE COMMENT'))
  assert.ok(h.split('<section').find((s) => s.includes('<h2>COMMENT 1</h2>')).includes('THE POST IT IS UNDER'))
})
test('a part-way copy says so; long lists continue on more pages', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ kind: 'comment', post: P('p' + i), comment: C('p' + i, 'c' + i), sub: 's', date: '2026-11-2' + (i % 9), score: 1, hits: {}, postImg: PNG, comImg: PNG }))
  const h = reportHtml(job, many, Array.from({ length: 20 }, (_, i) => ({ post: P('m' + i), reason: 'x' })), { final: false, done: 50, total: 70 })
  assert.match(h, /Part-way copy/); assert.match(h, /50 of 70 items/)
  const pages = (h.match(/class="pg /g) || []).length
  assert.equal(pages, 1 + 2 + 50 + 2); assert.match(h, new RegExp('Page ' + pages + ' of ' + pages))
})
test('esc escapes quotes too', () => assert.equal(esc(`<a href="x" onclick='y'>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;'))

test('the cover never shows a zero: no posts means no POSTS tile, no deleted means no DELETED tile', async () => {
  const { tiles } = await import('./pdf.js')
  const h = tiles({ nPost: 0, nCom: 3, live: 3, deleted: 0, upvotes: 0, subs: 2 })
  assert.ok(h.includes("<b>3</b><span>MENTIONS"), h); assert.ok(!/POST|DELETED|UPVOTES|>0</.test(h), h)
})
