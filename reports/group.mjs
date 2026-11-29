// Report order and headings: a post the brand published comes first, then the comments the brand put under it.
// Pure functions (no network) so they can be tested: node --test reports/group.test.mjs
const postId = (u) => { const m = String(u || '').match(/\/comments\/([a-z0-9]+)/i); return m ? m[1].toLowerCase() : '' }

export function groupItems(items) {
  const own = new Set()
  for (const it of items) if (!it.comment) { const p = postId(it.post); if (p) own.add(p) }
  const groups = new Map(), order = []
  items.forEach((it, i) => {
    const p = postId(it.post), key = p && own.has(p) ? 'g' + p : 'i' + i
    if (!groups.has(key)) { groups.set(key, []); order.push(key) }
    groups.get(key).push(it)
  })
  return order.flatMap((k) => { const g = groups.get(k); return g.filter((x) => !x.comment).concat(g.filter((x) => x.comment)) })
}

// one heading per item, in the grouped order: POST n, COMMENT k OF m UNDER POST n, or COMMENT n (on someone else's post)
export function headings(list) {
  const postNo = new Map(); let nPost = 0, nCom = 0, nOther = 0
  const sibs = new Map()
  for (const it of list) if (it.comment) { const p = postId(it.post); sibs.set(p, (sibs.get(p) || []).concat([it])) }
  return list.map((it) => {
    const p = postId(it.post)
    if (!it.comment) { nPost++; if (p && !postNo.has(p)) postNo.set(p, nPost); return { h: 'POST ' + nPost, under: 0, kind: 'post' } }
    nCom++
    const pn = postNo.get(p)
    if (pn) { const s = sibs.get(p) || []; return { h: 'COMMENT ' + (s.indexOf(it) + 1) + ' OF ' + s.length + ' UNDER POST ' + pn, under: pn, kind: 'comment' } }
    nOther++
    return { h: 'COMMENT ' + nOther, under: 0, kind: 'comment' }
  })
}

export function counts(items) {
  const nPost = items.filter((i) => !i.comment).length
  return { nPost, nCom: items.length - nPost }
}
