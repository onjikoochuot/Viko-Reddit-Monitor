import test from 'node:test'
import assert from 'node:assert/strict'
import { groupItems, headings, counts } from './group.mjs'

const P = (id) => 'https://www.reddit.com/r/x/comments/' + id + '/t/'
const C = (id, c) => P(id) + c + '/'

test('a post comes first, then the comments under it, and other comments keep their place', () => {
  const items = [
    { post: P('aaa'), comment: C('aaa', 'c2') },     // comment under our post, listed before the post
    { post: P('zzz'), comment: C('zzz', 'o1') },     // comment on someone else's post
    { post: P('aaa'), comment: '' },                  // our post
    { post: P('aaa'), comment: C('aaa', 'c3') },
  ]
  const g = groupItems(items)
  assert.deepEqual(g.map((x) => x.comment ? x.comment.split('/').slice(-2)[0] : 'POST'), ['POST', 'c2', 'c3', 'o1'])
  assert.deepEqual(headings(g).map((h) => h.h), ['POST 1', 'COMMENT 1 OF 2 UNDER POST 1', 'COMMENT 2 OF 2 UNDER POST 1', 'COMMENT 1'])
  const c = counts(items); assert.deepEqual([c.nPost, c.nCom], [1, 3])
})

test('only comments: numbered as comments, never called posts', () => {
  const g = groupItems([{ post: P('a'), comment: C('a', 'x') }, { post: P('b'), comment: C('b', 'y') }])
  assert.deepEqual(headings(g).map((h) => h.h), ['COMMENT 1', 'COMMENT 2'])
})

test('two posts each with comments stay in separate groups', () => {
  const g = groupItems([{ post: P('a'), comment: '' }, { post: P('b'), comment: '' }, { post: P('b'), comment: C('b', 'k') }, { post: P('a'), comment: C('a', 'j') }])
  assert.deepEqual(headings(g).map((h) => h.h), ['POST 1', 'COMMENT 1 OF 1 UNDER POST 1', 'POST 2', 'COMMENT 1 OF 1 UNDER POST 2'])
})
