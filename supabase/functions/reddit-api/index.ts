// Supabase Edge Function: reddit-api
// Lets the Reddit Monitor page search Reddit through AnyAPI without ever showing the key to the browser.
// The key lives ONLY in the Supabase secret named ANYAPI_KEY. It is never written in this file.
// Turn "Verify JWT" OFF for this function: it checks every caller itself (signed-in team member, worker key or checker key).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const BASE = 'https://api.getanyapi.com/v1/run/'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const out = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })

// ---------- AnyAPI call ----------
// AnyAPI says: send ONLY the fields an API declares. So the function first reads the field list of each API (GET /v1/apis/{sku}),
// renames my fields to the declared names, and drops any that are not declared. If a call is still refused, it is retried with
// only the main field (query or url). A wrong shape costs nothing.
const API_INFO = 'https://api.getanyapi.com/v1/apis/'
const SUBN = new Map<string, { n: number; t: number }>() // community sizes already looked up
let SUBSKU: string | null | undefined = undefined
// AnyAPI's data sources for each API (learned from its answers); one source can give only part of a thread
const SRC_IDS: Record<string, string[]> = { 'reddit.post_comments': ['anonymous-giraffe', 'anonymous-bison-9321fc54', 'anonymous-lemur', 'anonymous-giraffe-5e3cbaa1'] }
const ALIAS: Record<string, string[]> = {
  query: ['query', 'q', 'keyword', 'keywords', 'search', 'searchquery', 'search_query', 'term', 'text'],
  sort: ['sort', 'sortby', 'sort_by', 'order', 'orderby', 'order_by'],
  timeframe: ['timeframe', 'time', 't', 'period', 'timerange', 'time_range', 'timefilter', 'time_filter', 'date_range'],
  cursor: ['cursor', 'after', 'pagetoken', 'page_token', 'nextcursor', 'next_cursor', 'next', 'page'],
  url: ['url', 'posturl', 'post_url', 'link', 'permalink', 'postlink', 'post_link'],
  limit: ['limit', 'count', 'max', 'maxcomments', 'max_comments', 'maxitems', 'max_items', 'num', 'size', 'pagesize', 'page_size'],
}
type Info = { props: Record<string, any>; required: string[] } | null
const infoCache: Record<string, { at: number; info: Info }> = {}
async function infoOf(sku: string, key: string): Promise<Info> {
  const c = infoCache[sku]
  if (c && Date.now() - c.at < (c.info ? 6 * 3600e3 : 10 * 60e3)) return c.info
  let info: Info = null
  try {
    const r = await fetch(API_INFO + sku, { headers: { Authorization: 'Bearer ' + key } })
    const j: any = await r.json().catch(() => null)
    const root = j && (j.api || j.data || j)
    const sc = root && (root.inputSchema || root.input_schema || (root.schema && (root.schema.input || root.schema.inputSchema)) || root.input)
    const props = sc && (sc.properties || (sc.schema && sc.schema.properties))
    if (r.ok && isObj(props)) info = { props, required: Array.isArray(sc.required) ? sc.required : [] }
  } catch { /* offline: the plain names are used */ }
  infoCache[sku] = { at: Date.now(), info }
  return info
}
function enumFit(spec: any, v: any): any {
  const en = spec && (Array.isArray(spec.enum) ? spec.enum : null)
  if (!en) return v
  if (en.includes(v)) return v
  const lv = String(v).toLowerCase()
  const hit = en.find((e: any) => String(e).toLowerCase() === lv) ?? en.find((e: any) => String(e).toLowerCase().includes(lv)) ?? en.find((e: any) => lv.includes(String(e).toLowerCase()))
  return hit === undefined ? undefined : hit
}
function fit(info: Info, input: Record<string, unknown>): Record<string, unknown> {
  if (!info) return input
  const names = Object.keys(info.props), low = (n: string) => n.toLowerCase().replace(/[\s-]/g, '')
  const outp: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) {
    if (v == null || v === '') continue
    const al = ALIAS[k] || [k]
    let name = names.find((n) => n === k) || names.find((n) => low(n) === low(k)) || names.find((n) => al.includes(low(n)))
    if (!name && (k === 'query' || k === 'url')) { const req = info.required.filter((n) => !outp[n]); if (req.length === 1) name = req[0] }
    if (!name && k === 'cursor') name = names.find((n) => /cursor|after|token|continu|next|offset/i.test(n))
    if (!name && k === 'sort') name = names.find((n) => /sort|order/i.test(n))
    if (!name && k === 'limit') name = names.find((n) => /limit|count|max|size|amount|number/i.test(n) && !/depth/i.test(n))
    if (!name) continue // not declared: not sent
    const fv = enumFit(info.props[name], v)
    if (fv !== undefined) outp[name] = fv
  }
  return outp
}
let shape: 'flat' | 'input' | '' = ''
async function post(sku: string, input: Record<string, unknown>, key: string, route: Record<string, unknown> | null = null) {
  const tries: ('flat' | 'input')[] = shape ? [shape] : ['flat', 'input']
  let last: { status: number; json: any; text: string } = { status: 0, json: null, text: '' }
  // AnyAPI now wants "source" as a list (["anonymous-giraffe"]); a single word was refused with 400 on every call
  if (route && route.source != null && !Array.isArray(route.source)) route = { ...route, source: [route.source] }
  for (const t of tries) {
    const r = await fetch(BASE + sku, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(t === 'flat' ? { ...input, ...(route || {}) } : { input, ...(route || {}) }),
    })
    const text = await r.text()
    let json: any = null
    try { json = JSON.parse(text) } catch { /* not json */ }
    last = { status: r.status, json, text }
    if (r.ok) { shape = t; return last }
    if (r.status === 401 || r.status === 402 || r.status === 429 || r.status >= 500) return last
    // 4xx that looks like a wrong body shape: try the other one
  }
  return last
}
// every paid AnyAPI call is added to the spend log (api_spend: day, function, API, calls, dollars), so the owner sees the real cost per day
// deno-lint-ignore no-explicit-any
async function run(sku: string, input: Record<string, unknown>, key: string): Promise<any> {
  const r: any = await run0(sku, input, key)
  try {
    const j = (r && r.json) || {}, usd = Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0
    if (r && r.status >= 200 && r.status < 300) createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!).rpc('spend_add', { p_fn: 'reddit-api', p_sku: sku, p_usd: usd }).then(() => {}, () => {})
  } catch { /* the log never stops the work */ }
  return r
}
async function run0(sku: string, input: Record<string, unknown>, key: string) {
  const route = isObj(input.__route) ? input.__route as Record<string, unknown> : null
  if (route) { input = { ...input }; delete input.__route }
  const info = await infoOf(sku, key)
  const sent = fit(info, input)
  let r = await post(sku, sent, key, route)
  const refused = (x: { status: number }) => x.status >= 400 && x.status < 500 && ![401, 402, 403, 429].includes(x.status)
  if (refused(r)) { // still refused: try again with only the main field
    const main: Record<string, unknown> = {}
    if (input.query != null) main.query = input.query
    else if (input.url != null) main.url = input.url
    const m = fit(info, main)
    if (Object.keys(m).length && JSON.stringify(m) !== JSON.stringify(sent)) { const r2 = await post(sku, m, key, route); if (!refused(r2)) r = r2; else r = { ...r2, text: r.text || r2.text } }
  }
  if (!(r.status >= 200 && r.status < 300)) console.error('AnyAPI', sku, r.status, 'sent', JSON.stringify(info ? fit(info, input) : input).slice(0, 200), 'got', r.text.slice(0, 300))
  return r
}

// ---------- reading whatever shape the reply has ----------
const isObj = (x: any) => x && typeof x === 'object' && !Array.isArray(x)
function findArray(root: any, want: (o: any) => boolean, keys: string[]): any[] {
  const seen = new Set<any>()
  const walk = (n: any, d: number): any[] | null => {
    if (!n || typeof n !== 'object' || seen.has(n) || d > 5) return null
    seen.add(n)
    if (Array.isArray(n)) {
      if (n.length && n.some((x) => isObj(x) && want(x))) return n
      for (const x of n) { const r = walk(x, d + 1); if (r) return r }
      return null
    }
    for (const k of keys) if (k in n) { const r = walk(n[k], d + 1); if (r) return r }
    for (const k of Object.keys(n)) { const r = walk(n[k], d + 1); if (r) return r }
    return null
  }
  return walk(root, 0) || []
}
const pick = (o: any, ks: string[]) => { for (const k of ks) if (o && o[k] != null && o[k] !== '') return o[k]; return undefined }
const str = (v: any) => (v == null ? '' : String(v))
const secs = (v: any): number => {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v)
  const n = Number(v); if (!isNaN(n)) return secs(n)
  const t = Date.parse(String(v)); return isNaN(t) ? 0 : Math.floor(t / 1000)
}
const bool = (v: any) => v === true || v === 'true' || v === 1
function nextOf(j: any): string {
  const o = j && (j.output ?? j)
  const cands = [o, o && o.data, j]
  for (const c of cands) {
    if (!isObj(c)) continue
    const v = pick(c, ['nextCursor', 'next_cursor', 'cursor', 'after', 'next', 'nextPageToken', 'next_page_token', 'continuation', 'continuationToken', 'continuation_token'])
    if (typeof v === 'string' && v) return v
    if (isObj(c.pagination) || isObj(c.page)) {
      const p = c.pagination || c.page
      const w = pick(p, ['nextCursor', 'next_cursor', 'cursor', 'after', 'next'])
      if (typeof w === 'string' && w) return w
    }
  }
  return ''
}
// ---------- pictures in a post (Reddit and the other sites) ----------
// Walks the post's own data and keeps real pictures: the main image, every gallery picture,
// a linked page's preview and a video's cover. Avatars, icons, awards and emoji are skipped.
const IMG_HOST = /(^|\.)(redd\.it|redditmedia\.com|imgur\.com|ytimg\.com|ggpht\.com|googleusercontent\.com|twimg\.com|licdn\.com|fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/i
const IMG_SKIPKEY = /avatar|icon|emoji|award|flair|logo|banner|badge|profile|author|^user$|^owner$|^channel$|^from$|^actor$|^creator$|^poster$|comments|replies|sr_detail|all_awardings|community|subreddit_?(icon|banner)?$/i
const IMG_BADURL = /thumbs\.redditmedia|profile_images|profile-displayphoto|company-logo|emoji|avatar|\/award|styles\.redditmedia|\/icon|communityIcon|static\.xx\.fbcdn|rsrc\.php|\/p\d+x\d+\/|s\d\d-c-k|yt3\.ggpht/i
function imgKey(u: string): string {
  try {
    const x = new URL(u)
    if (/ytimg\.com$/i.test(x.hostname)) { const m = x.pathname.match(/\/vi(?:_webp)?\/([^/]+)/); if (m) return 'yt:' + m[1] }
    const last = x.pathname.split('/').filter(Boolean).pop() || x.pathname
    return x.hostname.replace(/^(i|preview|external-preview)\./, '') + ':' + last.replace(/\.(jpe?g|png|webp|gif)$/i, '')
  } catch { return u }
}
function imagesOf(root: any, max = 8): string[] {
  const best = new Map<string, { u: string; w: number; o: number }>(); let order = 0, seen = 0
  const consider = (raw: string, w: number) => {
    let u = String(raw || '').replace(/&amp;/g, '&').trim(); if (!/^https:\/\//i.test(u) || u.length > 1500) return
    let host = ''; try { host = new URL(u).hostname } catch { return }
    if (!IMG_HOST.test(host) || IMG_BADURL.test(u)) return
    const isPic = /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u) || /^(i|preview|external-preview)\.redd\.it$/i.test(host) || /pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)/i.test(u) || /media\.licdn\.com\/dms\/image/i.test(u) || /fbcdn\.net/i.test(host) || /i\.imgur\.com/i.test(u) || /ytimg\.com\/vi/i.test(u)
    if (!isPic) return
    if (/\.gif(\?|$)/i.test(u) && /preview\.redd\.it/i.test(host)) return
    const k = imgKey(u), had = best.get(k)
    if (!had) best.set(k, { u, w, o: order++ })
    else if ((w || 0) > (had.w || 0) && (w || 0) <= 2400) best.set(k, { u, w, o: had.o })
  }
  const walk = (v: any, d: number, key: string) => {
    if (seen++ > 4000 || d > 7 || v == null) return
    if (typeof v === 'string') { consider(v, 0); return }
    if (Array.isArray(v)) { for (const x of v.slice(0, 60)) walk(x, d + 1, key); return }
    if (typeof v !== 'object') return
    const w = Number(v.width ?? v.x ?? v.w) || 0
    for (const k of Object.keys(v)) {
      if (IMG_SKIPKEY.test(k)) continue
      const x = v[k]
      if (typeof x === 'string' && /^(url|u|src|source|image|imageUrl|image_url|thumbnail|thumbnailUrl|thumbnail_url|media_url_https|media_url|url_overridden_by_dest|full_picture|picture|display_url|uri|mediaUrl)$/i.test(k)) consider(x, w || (k === 'url_overridden_by_dest' ? 9999 : 0))
      else walk(x, d + 1, k)
    }
  }
  walk(root, 0, '')
  return [...best.values()].sort((a, b) => a.o - b.o).map((x) => x.u).slice(0, max)
}
// a post that shares another Reddit post (a crosspost): where the first one is
function xpostOf(p: any, id: string): { sub: string; url: string } | null {
  const l = p && (p.crosspost_parent_list || p.crosspostParentList), o = Array.isArray(l) ? l[0] : null
  for (const v of [o && o.permalink, p && p.url, p && p.url_overridden_by_dest, p && p.link, p && p.contentUrl]) {
    const m = str(v).match(/^(?:https?:\/\/(?:www\.|old\.|new\.)?reddit\.com)?\/r\/(\w+)\/comments\/(\w+)/i)
    if (m && id && m[2].toLowerCase() !== id.toLowerCase()) return { sub: m[1], url: 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/' }
  }
  return null
}
function normPost(p: any) {
  const permalink = str(pick(p, ['permalink', 'postUrl', 'url', 'link', 'postLink']))
  const full = /^https?:/i.test(permalink) ? permalink : permalink ? 'https://www.reddit.com' + permalink : ''
  const rel = full.replace(/^https?:\/\/(www\.|old\.|new\.)?reddit\.com/i, '')
  let id = str(pick(p, ['id', 'postId', 'post_id', 'name'])).replace(/^t3_/, '')
  if (!id) { const m = rel.match(/\/comments\/(\w+)/); if (m) id = m[1] }
  const sub = str(pick(p, ['subreddit', 'subredditName', 'subreddit_name', 'sub', 'community'])).replace(/^\/?r\//i, '')
  const sub2 = sub || (rel.match(/^\/r\/(\w+)/i) || [])[1] || ''
  return {
    id,
    title: str(pick(p, ['title', 'postTitle', 'name_'])),
    selftext: str(pick(p, ['selftext', 'selfText', 'text', 'body', 'content', 'postText'])),
    subreddit: sub2,
    permalink: rel.startsWith('/') ? rel : full ? rel : '',
    created_utc: secs(pick(p, ['created_utc', 'createdUtc', 'created', 'createdAt', 'postedAt', 'date', 'timestamp'])),
    num_comments: Number(pick(p, ['num_comments', 'numComments', 'commentCount', 'comments', 'commentsCount'])) || 0,
    score: Number(pick(p, ['score', 'upvotes', 'ups', 'points'])) || 0,
    author: str(pick(p, ['author', 'authorName', 'username', 'user'])),
    over_18: bool(pick(p, ['over_18', 'over18', 'isNsfw', 'nsfw', 'isOver18'])),
    locked: bool(pick(p, ['locked', 'isLocked'])),
    archived: bool(pick(p, ['archived', 'isArchived'])),
    removed_by_category: str(pick(p, ['removed_by_category', 'removedByCategory'])) || null,
    quarantine: bool(pick(p, ['quarantine', 'isQuarantined'])),
    removed: bool(pick(p, ['removed', 'isRemoved', 'is_removed'])),
    images: imagesOf(p),
    xpost: xpostOf(p, id),
    subs_n: (() => { const v = Number(pick(p, ['subredditSubscribers', 'subreddit_subscribers', 'subredditMembers', 'communityMembers', 'subscribers'])); return Number.isFinite(v) && v > 0 ? v : null })(),
    // where a link post points to (another website), if anywhere
    link: (() => { for (const k of ['url_overridden_by_dest', 'urlOverriddenByDest', 'url', 'link', 'externalUrl', 'linkUrl', 'contentUrl']) { const v = str(p && p[k]); if (/^https?:\/\//i.test(v) && !/^https?:\/\/([a-z0-9-]+\.)?(reddit\.com|redd\.it|reddituploads\.com)\//i.test(v)) return v } return '' })(),
  }
}
// a Reddit comment id: short, letters and digits (t1_ removed, lower case). Anything else is not trusted as an id.
const cleanId = (v: string) => { const x = String(v || '').trim().replace(/^t1_/i, '').toLowerCase(); return /^[a-z0-9_]{1,16}$/.test(x) ? x : '' }
// the comment id in any Reddit comment link: /comments/POST/slug/ID/, /comments/POST/comment/ID/, /comments/POST/slug/comment/ID/
function cidOf(url: string): string {
  const m = String(url || '').split(/[?#]/)[0].match(/\/comments\/[a-z0-9]+\/(.*)$/i); if (!m) return ''
  const seg = m[1].split('/').filter(Boolean)
  const i = seg.indexOf('comment'); if (i >= 0 && seg[i + 1]) return cleanId(seg[i + 1])
  return seg.length >= 2 ? cleanId(seg[1]) : ''
}
function normComment(c: any) {
  const parent = str(pick(c, ['parentId', 'parent_id', 'parent']))
  const depth = pick(c, ['depth', 'level'])
  return {
    id: cleanId(str(pick(c, ['id', 'commentId', 'comment_id', 'name']))),
    body: str(pick(c, ['body', 'text', 'content', 'selftext'])),
    author: str(pick(c, ['author', 'authorName', 'username', 'user'])),
    score: Number(pick(c, ['score', 'upvotes', 'ups', 'points'])) || 0,
    parent,
    top: (depth != null ? Number(depth) === 0 : false) || !parent || /^t3_/.test(parent),
    created_utc: secs(pick(c, ['created_utc', 'createdUtc', 'created', 'createdAt', 'postedAt'])),
  }
}
function postObj(j: any): any {
  const o = j && j.output, d = o && o.data
  const c = [d && d.post, o && o.post, j && j.post, d, o, j].find((x) => isObj(x) && postLike(x))
  if (c) return c
  const a = findArray(j, postLike, ['post', 'posts'])
  return a.length ? a[0] : null
}
const postLike = (o: any) => !!pick(o, ['title', 'postTitle']) && !!pick(o, ['permalink', 'url', 'link', 'postUrl', 'id', 'postId'])
const commentLike = (o: any) => !!pick(o, ['body', 'text', 'content']) && !pick(o, ['title'])


let CSKU = '' // the comment-search name that worked
let CSKU_NO = 0 // when none worked (asked again after 6 hours)
// ---------- who is calling ----------

// A short shared cache for paid look-ups (searches 15 minutes, post reads 30 minutes): when two people open the same
// search or post, AnyAPI is paid once. Stored in api_cache (only this server can read it); old rows are cleared as it goes.
const CACHE_MIN: Record<string, number> = { search: 180, read: 120 } // 11 Dec 2026: kept longer (3 h / 2 h) so repeated searches and reads are paid once
let cacheSb: any = null
const cacheDb = () => cacheSb || (cacheSb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!))
const cacheKey = (op: string, b: any) => (op === 'read' ? 'read2' : op) + '|' + JSON.stringify(op === 'search' ? [String(b.query || '').trim().toLowerCase(), b.sort || '', b.timeframe || '', b.cursor || ''] : [String(b.url || '').trim().toLowerCase().replace(/^http:/, 'https:').replace(/[?#].*$/, '').replace(/\/$/, ''), Number(b.pages) || 3, !!b.deep])
async function cacheGet(op: string, b: any) {
  if (!CACHE_MIN[op] || b.fresh) return null
  try { const r = await cacheDb().from('api_cache').select('v,at').eq('k', cacheKey(op, b)).maybeSingle(); if (r.data && Date.now() - Date.parse(r.data.at) < (op === 'search' && b.sort === 'new' ? 5 : CACHE_MIN[op]) * 60000) return r.data.v } catch (_e) { /* no cache: ask AnyAPI */ }
  return null
}
async function cachePut(op: string, b: any, v: any) {
  if (!CACHE_MIN[op] || !v || !v.ok) return v
  try { await cacheDb().from('api_cache').upsert({ k: cacheKey(op, b), v, at: new Date().toISOString() }); if (Math.random() < 0.05) await cacheDb().from('api_cache').delete().lt('at', new Date(Date.now() - 864e5).toISOString()) } catch (_e) { /* fine without */ }
  return v
}
const svcCache = new Map<string, boolean>()
async function isService(token: string): Promise<boolean> { // the Supabase service key (any format): only it can read the locked app_secret table
  if (!token) return false
  if (token === (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')) return true
  if (svcCache.has(token)) return svcCache.get(token)!
  let ok = false
  try {
    const r = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/app_secret?select=k&limit=1', {
      headers: { apikey: token, ...(token.startsWith('eyJ') ? { Authorization: 'Bearer ' + token } : {}) },
    })
    const j = r.ok ? await r.json() : null
    ok = Array.isArray(j) && j.length > 0
  } catch { /* not a service key */ }
  svcCache.set(token, ok)
  return ok
}
async function checkerOk(k: string): Promise<boolean> { // the same checker key the GitHub checker and the browser checker already use
  if (!k) return false
  try {
    const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const r = await svc.from('app_secret').select('v').eq('k', 'checker').single()
    return !r.error && !!r.data && r.data.v === k
  } catch { return false }
}

// ---------- reading posts, videos, comments and transcripts from any site ----------
const num = (v: any) => { if (v == null || v === '') return null; if (typeof v === 'number') return v; if (isObj(v)) return num(pick(v, ['count', 'total', 'value'])); const s = String(v).replace(/,/g, '').trim(); const m = s.match(/^([\d.]+)\s*([kmb])?/i); if (!m) return null; return Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 } as any)[(m[2] || '').toLowerCase()] || Number(m[1])) }
const nameOf = (v: any): string => !v ? '' : typeof v === 'string' ? v : str(pick(v, ['name', 'fullName', 'full_name', 'title', 'username', 'screen_name', 'screenName', 'handle', 'channelTitle', 'displayName']))
function anyItem(o: any) {
  const au = pick(o, ['author', 'user', 'owner', 'channel', 'from', 'actor', 'creator', 'poster'])
  const id = str(pick(o, ['id', 'videoId', 'video_id', 'tweetId', 'tweet_id', 'rest_id', 'postId', 'post_id', 'urn', 'activityId', 'activity_urn', 'shareUrn']))
  let url = str(pick(o, ['url', 'link', 'permalink', 'postUrl', 'post_url', 'videoUrl', 'video_url', 'tweetUrl', 'tweet_url', 'shareUrl', 'share_url', 'webUrl', 'canonicalUrl']))
  if (!/^https?:/i.test(url)) url = ''
  return {
    id, url,
    title: str(pick(o, ['title', 'headline', 'videoTitle', 'name_title'])),
    text: str(pick(o, ['text', 'full_text', 'fullText', 'content', 'description', 'body', 'caption', 'message', 'commentary', 'snippet', 'postText'])),
    author: nameOf(au) || str(pick(o, ['authorName', 'author_name', 'channelTitle', 'channelName', 'channel_name', 'username', 'screen_name', 'userName', 'pageName'])),
    author_url: str(au && isObj(au) ? pick(au, ['url', 'link', 'profileUrl', 'profile_url']) : '') || str(pick(o, ['authorUrl', 'channelUrl', 'profileUrl'])),
    created_utc: secs(pick(o, ['created_utc', 'createdAt', 'created_at', 'publishedAt', 'published_at', 'publishTime', 'date', 'time', 'postedAt', 'posted_at', 'timestamp', 'uploadDate', 'upload_date', 'postedDate'])),
    likes: num(pick(o, ['likes', 'likeCount', 'like_count', 'favorite_count', 'favoriteCount', 'reactions', 'reactionCount', 'reaction_count', 'numLikes', 'totalReactionCount'])),
    comments: num(pick(o, ['commentCount', 'comment_count', 'commentsCount', 'comments_count', 'reply_count', 'replyCount', 'numComments', 'comments'])),
    views: num(pick(o, ['views', 'viewCount', 'view_count', 'plays', 'playCount', 'impressions', 'views_count'])),
    shares: num(pick(o, ['shares', 'shareCount', 'share_count', 'retweet_count', 'retweetCount', 'reposts', 'repostCount'])),
    duration: str(pick(o, ['duration', 'lengthText', 'length', 'durationText'])),
    thumb: str(pick(o, ['thumbnail', 'thumbnailUrl', 'thumbnail_url', 'image', 'imageUrl'])),
    images: imagesOf(o),
  }
}
const itemLike = (o: any) => !!(pick(o, ['title', 'headline', 'text', 'full_text', 'content', 'description', 'caption', 'message', 'commentary']) && pick(o, ['id', 'videoId', 'video_id', 'tweetId', 'rest_id', 'postId', 'urn', 'url', 'link', 'permalink', 'postUrl', 'videoUrl']))
function anyItems(j: any): any[] { const a = findArray(j, itemLike, ['results', 'items', 'videos', 'posts', 'tweets', 'data', 'output', 'contents']); return a.filter(isObj).map(anyItem).filter((x: any) => x.title || x.text) }
const comLike = (o: any) => !!pick(o, ['text', 'textDisplay', 'textOriginal', 'comment', 'body', 'content', 'full_text', 'message']) && !pick(o, ['title', 'videoTitle'])
function anyComments(j: any): any[] {
  const a = findArray(j, (o: any) => comLike(o) || (isObj(o.snippet) && isObj(o.snippet.topLevelComment)), ['comments', 'replies', 'items', 'results', 'data', 'output'])
  return a.filter(isObj).map((o: any) => { const sn = isObj(o.snippet) && isObj(o.snippet.topLevelComment) ? o.snippet.topLevelComment.snippet : o; return { id: str(pick(o, ['id', 'commentId', 'rest_id'])), author: nameOf(pick(sn, ['author', 'user', 'from'])) || str(pick(sn, ['authorDisplayName', 'authorName', 'author_name', 'username', 'screen_name'])), text: str(pick(sn, ['text', 'textDisplay', 'textOriginal', 'comment', 'body', 'content', 'full_text', 'message'])), likes: num(pick(sn, ['likes', 'likeCount', 'like_count', 'favorite_count', 'reactions'])) || 0, created_utc: secs(pick(sn, ['publishedAt', 'createdAt', 'created_at', 'date', 'time'])) } }).filter((c: any) => c.text)
}
function anyTranscript(j: any): string {
  const o = j && (j.output ?? j), d = isObj(o) && isObj(o.data) ? o.data : o
  const direct = isObj(d) ? pick(d, ['transcript', 'transcriptText', 'transcript_text', 'captions', 'subtitles', 'fullText', 'text']) : null
  if (typeof direct === 'string' && direct.length > 40) return direct.slice(0, 200000)
  const seg = findArray(j, (x: any) => typeof pick(x, ['text', 'snippet', 'caption']) === 'string' && (pick(x, ['start', 'offset', 'startMs', 'start_ms', 'begin', 'timestamp', 'duration', 'dur']) != null), ['transcript', 'segments', 'captions', 'content', 'data', 'output', 'subtitles'])
  if (seg.length) return seg.map((x: any) => str(pick(x, ['text', 'snippet', 'caption']))).join(' ').replace(/\s+/g, ' ').slice(0, 200000)
  return Array.isArray(direct) ? direct.map((x: any) => typeof x === 'string' ? x : str(pick(x, ['text']))).join(' ').slice(0, 200000) : ''
}
// ---------- live or deleted ----------
// When a check finds no proof either way, the last proven answer is kept. Never proven either way: 'checking'
// (shown as "Being confirmed"), never Deleted, and checked again. Links added in the last 24 hours count as live.
// <truth>  (same as reports/rules.js; a test keeps them equal)
// THE answer, used by the app, the checker, the teammates' "Check" and the reports alike:
// 1) What a logged-out visitor sees when the link itself is opened (a "page check"), or a person's mark "by hand", decides.
//    That is what clients see. A different answer from Reddit's data feed only reopens it after a day (the page is then
//    opened again), so the answer cannot flip back and forth between checks.
// 2) Without a page check: Reddit's data feed. Proof of deletion: shown as [removed]/[deleted], the whole thread read
//    without it (every comment Reddit counts). Missing from a profile is NOT proof (profiles get deleted, suspended or hidden). A note from the old report check "(checked on the page)" and an
//    old entry with no reason are not proof. A check with no proof never counts either way.
// Not sure = 'checking' ("Being confirmed", never deleted); those links get a page check within a few minutes.
const PROOF_GONE = /by hand|gave all (\d+) of the post's \1 comments|shown as \[(?!removed\] or \[deleted\] \(the post\))|uploaded file says deleted|logged-out view|page check|post was removed/
const STRONG = /^page check:|^report check: seen live|logged-out view:|by hand|^comment irrelevant as post was removed/
const OLD_PAGE_CHECK = /checked on the page/
// the link was changed, undone or put back: everything before that is about another link or an earlier try
const RESET = /^(link changed|undone by hand|post undone|post is live again|checked again with the new rule)/
function isProofGone(e: any) { const m = String((e && e.m) || ''); return m !== '' && !OLD_PAGE_CHECK.test(m) && PROOF_GONE.test(m) }
function decisive(e: any) { return !!e && (e.s === 'live' || e.s === 'removed') && !/^no proof/.test(String(e.m || '')) }
function isStrong(e: any) { const m = String((e && e.m) || ''); return decisive(e) && !OLD_PAGE_CHECK.test(m) && STRONG.test(m) }
// -> { s: 'live' | 'removed' | 'checking', proven: true/false }
function truthOf(hist: any, publishedAt: any, now: any) {
  let h: any[] = Array.isArray(hist) ? hist : []
  for (let i = h.length - 1; i >= 0; i--) if (RESET.test(String((h[i] && h[i].m) || ''))) { h = h.slice(i + 1); break }
  now = now || Date.now()
  let newer: any = null
  for (let i = h.length - 1; i >= 0; i--) { // 1) the newest page check (or mark by hand)
    const e = h[i]
    if (!decisive(e)) continue
    if (isStrong(e)) {
      if (newer && newer.s !== e.s && now - (Number(e.t) || 0) > 864e5) return { s: 'checking', proven: false }
      return { s: e.s, proven: true }
    }
    if (!newer) newer = e
  }
  let doubt = false // 2) a newer 'deleted' without proof makes an older 'live' uncertain: then it is 'checking'
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i]
    if (!decisive(e)) continue
    if (e.s === 'live') return doubt ? { s: 'checking', proven: false } : { s: 'live', proven: true }
    if (isProofGone(e)) return { s: 'removed', proven: true }
    doubt = true
  }
  if (!doubt && h.some((e: any) => e && e.s === 'live')) return { s: 'live', proven: false }
  const pub = publishedAt ? new Date(publishedAt).getTime() : 0
  if (!doubt && pub && now - pub < 864e5) return { s: 'live', proven: false }
  return { s: 'checking', proven: false }
}
// What counts as deleted: only the text itself. A deleted, suspended or hidden PROFILE proves nothing: when the words of the
// post or comment can still be read, it is live. Shown as [removed], [deleted] or [ Removed by Reddit ... ] = deleted.
const GONE_TEXT = /^\[\s*(?:removed|deleted)\b[^\]]*\]$/i
function textGone(t: any) { return GONE_TEXT.test(String(t == null ? '' : t).trim()) }
function commentSeen(body: any) { const t = String(body == null ? '' : body).trim(); return !t ? 'unknown' : textGone(t) ? 'removed' : 'live' }
function postSeen(p: any) {
  if (!p) return 'unknown'
  const text = String(p.selftext || '').trim(), title = String(p.title || '').trim()
  if (p.removed_by_category || p.removed || textGone(text) || textGone(title)) return 'removed'
  if (/^\[deleted\]$/i.test(String(p.author || '').trim()) && !text) return 'unknown' // no words to judge by: the page is opened
  return title || text ? 'live' : 'unknown'
}
// </truth>
// The data feed was not sure (or saw it only on the profile, where a removed comment can still show): the page itself is
// opened within minutes to be certain, unless that was done in the last 3 days. confirm_at in the past = please open it.
function askPage(hist: any[], now: number) { const e = [...hist].reverse().find((x) => isStrong(x)); return !(e && now - (Number(e.t) || 0) < 3 * 864e5) }
function lastProven(hist: any[], publishedAt?: string | null): string { return truthOf(hist, publishedAt, Date.now()).s }
async function call(sku: string, input: Record<string, unknown>, key: string, acc: { cost: number; log?: string[] }): Promise<any | null> {
  const r = await run(sku, input, key)
  if (r.status === 402) { const e: any = new Error('The Reddit API wallet is empty.'); e.code = 'no_credit'; throw e }
  if (r.status === 401 || r.status === 403) { const e: any = new Error('AnyAPI did not accept the saved key.'); e.code = 'bad_key'; throw e }
  if (r.status < 200 || r.status >= 300) { const vm = String(r.text || '').match(/valid sources for this API: \[([^\]]+)\]/); if (vm) SRC_IDS[sku] = vm[1].split(',').map((x) => x.trim()).filter(Boolean); if (acc.log) acc.log.push(sku.replace('reddit.', '') + ' HTTP ' + r.status + ' ' + String(r.text || '').replace(/\s+/g, ' ').slice(0, 80)); return null }
  const j = r.json || {}
  acc.cost += Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0
  const src = str(j.source ?? j.provider ?? (isObj(j.output) ? (j.output.source ?? j.output.provider) : '') ?? '')
  ;(acc as any).src = src
  return j
}
// every comment anywhere in the answer, replies included (a reply under another comment is found too)
function allComments(j: any): any[] {
  const out: any[] = [], ids = new Set<string>(), seen = new Set<any>()
  const walk = (n: any, d: number) => {
    if (!n || typeof n !== 'object' || seen.has(n) || d > 40) return
    seen.add(n)
    if (Array.isArray(n)) { for (const x of n) walk(x, d + 1); return }
    if (commentLike(n)) {
      const c = normComment(n)
      if (c.body && !(c.id && ids.has(c.id))) { if (c.id) ids.add(c.id); out.push(c) }
    }
    for (const k of Object.keys(n)) if (n[k] && typeof n[k] === 'object') walk(n[k], d + 1)
  }
  walk(j, 0)
  return out
}
// the same words? (a team member may fix a typo or the formatting when posting)
const normT = (t: string) => String(t || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim()
function sameText(saved: string, onReddit: string): boolean {
  const x = normT(saved), y = normT(onReddit)
  if (!x || !y || x.length < 12 || y.length < 12) return x === y && !!x
  if (x === y) return true
  const n = Math.min(60, x.length, y.length)
  if (n >= 25 && (y.includes(x.slice(0, n)) || x.includes(y.slice(0, n)))) return true
  const wa = new Set(x.split(' ').filter((w) => w.length > 2)), wb = y.split(' ').filter((w) => w.length > 2)
  if (wa.size < 6 || !wb.length) return false
  const hit = new Set(wb.filter((w) => wa.has(w))).size
  return hit / Math.max(wa.size, new Set(wb).size) >= 0.7
}
async function commentsOf(url: string, key: string, acc: { cost: number }, maxPages: number, want = '', body = '') {
  const all: any[] = []; let post: any = null, cursor = '', done = false
  const hit = () => all.find((c) => (want && c.id === want) || (body && sameText(body, c.body)))
  for (let pg = 0; pg < maxPages; pg++) {
    const input: Record<string, unknown> = { url }
    if (cursor) input.cursor = cursor
    const j = await call('reddit.post_comments', input, key, acc)
    if (!j) break
    const have = new Set(all.map((c) => c.id)), got = allComments(j)
    got.forEach((c) => { if (!c.id || !have.has(c.id)) all.push(c) })
    if ((acc as any).log) (acc as any).log.push('comments ' + (url.match(/\/comments\/\w+\/(.*)$/) || [, ''])[1].slice(0, 30) + ' page ' + (pg + 1) + ': ' + got.length + (nextOf(j) ? ' +more' : '') + (postObj(j) ? '' : ' (no post info)') + (got.length ? '' : ' keys ' + Object.keys((j && (j.output || j)) || {}).slice(0, 6).join(',')))
    if (!post) { const po = postObj(j); post = po ? normPost(po) : null }
    cursor = nextOf(j)
    if (!cursor) { done = true; break }
    if ((want || body) && hit()) break
  }
  return { comments: all, post, done, hit: hit() || null }
}
// Read a post's comments deeply: at least the first 120, and up to 500 when the post has more than 120.
// The API gives about 25 at a time and its "next page" often adds very few, so when paging stalls it also asks
// for the comments in other orders (top, new, old, controversial...) and puts everything together.
async function readDeep(url: string, key: string, acc: { cost: number; log?: string[] }, n: number, want = '', body = '', until = Date.now() + 80000) {
  const target = n > 120 ? Math.min(500, n) : 120
  const all: any[] = [], ids = new Set<string>(); let post: any = null, done = false, req = 0
  want = cleanId(want)
  const hit = () => all.find((c) => (want && c.id === want) || (body && sameText(body, c.body))) || null
  let firstIds = ''
  const sig = (j: any) => allComments(j).slice(0, 10).map((c: any) => c.id).join(',')
  // only comments with a real Reddit id are counted: anything without one could be a placeholder and would make the count look bigger than it is
  const add = (j: any): number => { let k = 0; allComments(j).forEach((c: any) => { if (c.id && !ids.has(c.id)) { ids.add(c.id); all.push(c); k++ } }); if (!post) { const po = postObj(j); if (po) post = normPost(po) } return k }
  const enough = () => !!hit() || all.length >= target || (n > 0 && all.length >= n) || Date.now() > until
  // 1) page by page
  let cursor = '', stall = 0
  for (let pg = 0; pg < 24 && !enough(); pg++) {
    const input: Record<string, unknown> = { url }; if (cursor) input.cursor = cursor; else input.limit = 500 // as many as the API allows on the first page
    const j = await call('reddit.post_comments', input, key, acc); req++
    if (!j) break
    if (pg === 0) firstIds = sig(j)
    const k = add(j); cursor = nextOf(j)
    if (!cursor) { done = true; break }
    stall = k < 3 ? stall + 1 : 0
    if (stall >= 3) break
  }
  // 2) still short of the post's comment count: AnyAPI gets Reddit data from several sources, and one source can give
  //    only part of a thread (often no replies). Ask the other sources too and put everything together.
  //    (The API has no "sort" for comments, so asking for "newest first" gives the same answer: that is not used.)
  const others: string[] = []
  const short = () => n > 0 && (!all.length || all.length < n - Math.max(2, Math.ceil(n * 0.03)))
  const tried = new Set<string>()
  for (const id of (SRC_IDS['reddit.post_comments'] || [])) {
    if (!short() || enough() || req >= 40 || tried.size >= 4) break
    tried.add(id)
    let cur = '', got = 0, okSrc = false
    for (let pg = 0; pg < 8 && !enough() && req < 40; pg++) {
      const input: Record<string, unknown> = { url, __route: { source: id, allowFallbacks: false } }; if (cur) input.cursor = cur; else input.limit = 500
      const j = await call('reddit.post_comments', input, key, acc); req++
      if (!j) break
      okSrc = true; got += add(j); cur = nextOf(j); if (!cur) break
    }
    if (okSrc) others.push(id.replace(/^anonymous-/, '') + ' +' + got)
    if (n && all.length >= n) done = true
  }
  const orders = others
  if (acc.log) acc.log.push('read ' + all.length + (n ? ' of ' + n : '') + ' comments in ' + req + ' requests' + (orders.length ? ' (other sources: ' + orders.join(', ') + ')' : '') + (done ? ', reached the end' : ''))
  return { comments: all, post, done, hit: hit(), read: all.length, target, req }
}
// Reddit "share" links (reddit.com/r/name/s/AbC123, redd.it/abc) hide the real link. Follow them to the full link first.
const isShare = (u: string) => /reddit\.com\/(?:r|u|user)\/[\w-]+\/s\/\w+|redd\.it\/\w+|reddit\.app\.link\//i.test(u)
async function resolveShare(url: string): Promise<string> {
  if (!isShare(url)) return ''
  const full = (u: string) => /reddit\.com\/r\/\w+\/comments\/\w+/i.test(u) ? u.split(/[?#]/)[0].replace(/^http:/i, 'https:').replace(/\/\/(old|new|np|m)\.reddit/i, '//www.reddit').replace(/\/?$/, '/') : ''
  // Reddit refuses many servers, but it answers the programs that make link previews (chat apps and social sites). Try a few.
  const agents = [
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'Twitterbot/1.0',
    'WhatsApp/2.23.20.0',
    'TelegramBot (like TwitterBot)',
    'Discordbot/2.0 (+https://discordapp.com)',
  ]
  const tries = [url, url.replace(/\/\/(www\.)?reddit\.com/i, '//old.reddit.com'), url.replace(/\/\/(www\.)?reddit\.com/i, '//m.reddit.com')]
  const until = Date.now() + 25000 // never spend more than 25 seconds here
  for (const start of [...new Set(tries)]) for (const ua of agents) {
    if (Date.now() > until) return ''
    try {
      let u = start
      for (let i = 0; i < 4; i++) {
        const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 8000)
        const r = await fetch(u, { redirect: 'manual', signal: ac.signal, headers: { 'User-Agent': ua, Accept: 'text/html,*/*' } }).finally(() => clearTimeout(tm))
        const loc = r.headers.get('location')
        if (loc) { try { await r.body?.cancel() } catch { /* ignore */ } u = new URL(loc, u).toString(); const f = full(u); if (f) return f; continue }
        if (r.ok) { // no redirect: the page itself names its real address
          const html = (await r.text()).slice(0, 300000)
          const m = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) || html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i) || html.match(/https:\/\/www\.reddit\.com\/r\/\w+\/comments\/\w+\/[^"'\s<>\\]*/i)
          const f = m ? full((m[1] || m[0]).replace(/&amp;/g, '&')) : ''
          if (f) return f
        } else { try { await r.body?.cancel() } catch { /* ignore */ } }
        break
      }
    } catch { /* try the next one */ }
  }
  return ''
}
// What the website knows about a link: the words that were posted and the post it went under.
async function hintFor(url: string, given: any): Promise<{ post: string; body: string }> {
  const h = { post: str(given && given.post).trim(), body: str(given && given.body) }
  if (h.post && h.body) return h
  try {
    const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const u = url.replace(/\/+$/, '')
    const r = await svc.from('pieces').select('body, url, tasks(thread)').in('url', [u, u + '/']).limit(1)
    const p: any = r.data && r.data[0]
    if (p) { if (!h.body) h.body = str(p.body); if (!h.post) h.post = str(p.tasks && p.tasks.thread) }
  } catch { /* nothing known */ }
  return h
}
const postBase = (u: string) => { const m = u.match(/reddit\.com\/r\/(\w+)\/comments\/(\w+)/i); return m ? 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/' : '' }
async function postOfShare(url: string, key: string, acc: { cost: number }): Promise<string> { // a share link to a post -> the full post link
  if (!url) return ''
  if (!isShare(url)) return postBase(url)
  const f = await resolveShare(url)
  if (f) return postBase(f)
  try { // let the Reddit API open the share link itself
    const pj = await call('reddit.post', { url }, key, acc)
    const po = pj && postObj(pj)
    const pl = po ? String(normPost(po).permalink || '') : ''
    if (postBase('https://www.reddit.com' + pl)) return postBase('https://www.reddit.com' + pl)
    const g = await commentsOf(url, key, acc, 1)
    const pl2 = g.post && String(g.post.permalink || '')
    if (pl2 && postBase('https://www.reddit.com' + pl2)) return postBase('https://www.reddit.com' + pl2)
  } catch (e) { if ((e as any).code) throw e }
  return ''
}
const snip = (t: string) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return !t || textGone(t) ? null : t.slice(0, 300) }
// Is this comment still there? Looked up by its id, or (for share links) by its words under the right post.
async function commentState(postUrl: string, cid: string, body: string, key: string, acc: { cost: number; log?: string[] }, saved = '', who: { author?: string; accounts?: string[]; pub?: number } = {}) {
  const log: string[] = []; const prev = acc.log; acc.log = log
  try {
    let g: any = null, c: any = null
    cid = cleanId(cid)
    if (cid) { // the comment's own page first: one cheap request, in the link forms Reddit uses
      const forms = [...new Set([saved && /\/comments\/\w+\/[^/]*\/\w+/.test(saved) ? saved.split(/[?#]/)[0].replace(/\/?$/, '/') : '', postUrl + '_/' + cid + '/', postUrl + 'comment/' + cid + '/'].filter(Boolean))]
      for (const f of forms) {
        g = await commentsOf(f, key, acc, 1, cid)
        c = g.comments.find((x: any) => x.id === cid) || null
        if (c || g.comments.length) break
      }
    }
    let full: any = null, post = g && g.post
    if (!c && (!post || !post.title)) { // how many comments the post has decides how deep to read
      const pj = await call('reddit.post', { url: postUrl }, key, acc)
      const po = pj && postObj(pj)
      if (po) post = normPost(po)
    }
    if (!c) { // then read the post's comments deeply (120, or up to 500 on a busy post), replies included
      full = await readDeep(postUrl, key, acc, post && Number(post.num_comments) || 0, cid, cid ? '' : body)
      c = full.hit
      if (!post || !post.title) post = full.post
    }
    if (c) {
      const gone = textGone(c.body) // only its own text decides, never a deleted profile
      if (!gone && post && !post.title || !gone && !post) { // the comment's page did not say how its post is doing
        const pj = await call('reddit.post', { url: postUrl }, key, acc), po = pj && postObj(pj)
        if (po) post = normPost(po)
      }
      if (!gone && postSeen(post) === 'removed') return { found: true, r: { s: 'removed', score: c.score, replies: null, title: post.title || null, snip: snip(c.body), via: 'api', author: c.author === '[deleted]' ? '' : c.author, why: 'comment irrelevant as post was removed (the post it sits under is deleted on Reddit)' }, id: c.id, c, post }
      return { found: true, r: { s: gone ? 'removed' : 'live', score: c.score, replies: null, title: (post && post.title) || null, snip: gone ? null : snip(c.body), via: 'api', author: gone || c.author === '[deleted]' ? '' : c.author, why: gone ? 'shown as ' + String(c.body).trim() + ' in the thread' : '' }, id: c.id, c, post }
    }
    // Not in the thread the API gave. Reddit's API often leaves out replies, so look at the Reddit account's own
    // list of comments: the account that posted it (if known), then the other accounts used for this brand.
    const pid = (postUrl.match(/\/comments\/(\w+)/) || [])[1] || ''
    const accts = [...new Set([who.author || '', ...(who.accounts || [])].map((x) => String(x || '').replace(/^u\//i, '').trim()).filter((x) => /^[\w-]{3,20}$/.test(x)))].slice(0, 5)
    for (const u of accts) {
      if (!cid) break
      const since = (who.pub || 0) - 6 * 3600
      let cur = '', covered = false, hitC: any = null, seenN = 0
      for (let pg = 0; pg < 4; pg++) {
        const input: Record<string, unknown> = { username: u, sort: 'new', limit: 100 }; if (cur) input.cursor = cur
        const j = await call('reddit.user_comments', input, key, acc)
        if (!j) break
        const o = j.output ?? j
        if (isObj(o) && o.found === false) { log.push('u/' + u + ': account not found'); covered = false; break } // a deleted or suspended profile says nothing about the comment
        const L = findArray(j, (x: any) => !!pick(x, ['id', 'name']) && (pick(x, ['bodyPreview', 'body', 'postId', 'link_id', 'postTitle']) != null), ['comments', 'data', 'output', 'items', 'results']).filter(isObj)
        seenN += L.length
        for (const x of L) {
          const id = cleanId(str(pick(x, ['id', 'name']))), xp = cleanId(str(pick(x, ['postId', 'post_id', 'link_id'])).replace(/^t3_/i, ''))
          if (id === cid && (!xp || !pid || xp === pid.toLowerCase())) { hitC = x; break }
        }
        if (hitC) break
        const oldest = Math.min(...L.map((x: any) => secs(pick(x, ['createdUtc', 'created_utc', 'created'])) || Infinity))
        cur = nextOf(j)
        if (!cur || (since > 0 && oldest < since)) { covered = since > 0 || !cur; break }
      }
      log.push('u/' + u + ' comments: ' + seenN + (hitC ? ', found it' : covered ? ', not there' : ''))
      if (hitC) {
        const t = String(pick(hitC, ['bodyPreview', 'body']) || '').trim()
        const gone = textGone(t)
        return { found: true, r: { s: gone ? 'removed' : 'live', score: Number(pick(hitC, ['score'])) || 0, replies: null, title: (post && post.title) || str(pick(hitC, ['postTitle'])) || null, snip: gone ? null : (t ? snip(t) : null), via: 'api (on u/' + u + "'s profile)", author: u, why: gone ? 'shown as ' + t + " on u/" + u + "'s profile" : '' }, id: cid, c: null, post }
      }
      // Not on the profile is no proof either: people can hide comments on their profile.
    }
    const info = ' [' + log.join('; ').slice(0, 240) + ']'
    const n = post && Number(post.num_comments) || 0
    const read = full ? full.comments.length : 0
    if (!post || !post.title) return { found: false, r: { s: 'unknown', why: 'the post could not be opened by the API' + info } }
    // "Deleted" only on strong proof. Not finding a comment is NOT proof by itself: the API often gives only part of a
    // thread (Reddit hides replies behind "load more"), so a live comment can simply be missing from what it gave.
    // Proof = the API reached the end of the list AND gave (almost) every comment Reddit counts for the post.
    const complete = !!(full && read > 0 && n > 0 && read >= n)
    if (complete && !(who.pub && Date.now() / 1000 - who.pub < 7200)) return { found: false, r: { s: 'unknown', why: 'the comment was not in the API answer (the API gave all ' + n + ' of the post\'s ' + n + ' comments and it is not among them)' + info } }
    return { found: false, r: { s: 'unknown', why: 'not confirmed: the API showed ' + read + ' of the post\'s ' + n + ' comments and this one was not among them (Reddit\'s API often leaves out replies)' + (accts.length ? '' : '. Add the Reddit account that posted it (More > Reddit account) and it can be checked on that account') + info } }
  } finally { acc.log = prev }
}
async function checkOne(url: string, kind: string, key: string, acc: { cost: number }, item: any = {}): Promise<any> {
  url = String(url || '').trim().replace(/^http:/i, 'https:')
  const m = url.match(/^https?:\/\/(?:www\.|old\.|new\.|np\.|m\.)?reddit\.com\/r\/(\w+)\/comments\/(\w+)(?:\/[^/?#]*)?(?:\/(\w+))?/i)
  if (!m) {
    if (!isShare(url)) return { s: 'unknown', why: 'not a post or comment link' }
    const full = await resolveShare(url)
    const fm = full && cidOf(full)
    if (full && (kind !== 'comment' || fm)) { const r = await checkOne(full, kind, key, acc); return { ...r, resolved: full } }
    if (kind !== 'comment') {
      const pu = await postOfShare(url, key, acc)
      if (pu) { const r = await checkOne(pu, kind, key, acc); return { ...r, resolved: pu } }
      return { s: 'unknown', why: 'a share link that could not be opened' }
    }
    // A comment share link Reddit would not open: find the comment by its words under its post.
    const h = await hintFor(url, item)
    const pu = (full && postBase(full)) || await postOfShare(h.post, key, acc)
    if (!pu || !h.body) return { s: 'unknown', why: 'a share link that could not be opened' + (!h.body ? ' (the comment text is not saved, so it could not be looked up)' : ' (the post of this task is not known)') }
    const st = await commentState(pu, '', h.body, key, acc)
    if (st.found) { const res = pu + 'comment/' + st.id + '/'; return { ...st.r, resolved: res, via: 'api (found by its words)' } }
    return st.r
  }
  const postUrl = 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/'
  if (kind === 'comment') {
    const cid = cidOf(url)
    if (!cid) { // a post link saved for a comment: look for the comment's words under it
      const h = await hintFor(url, item)
      if (!h.body) return { s: 'unknown', why: 'no comment id in the link' }
      const st = await commentState(postUrl, '', h.body, key, acc)
      return st.found ? { ...st.r, resolved: postUrl + 'comment/' + st.id + '/' } : st.r
    }
    return (await commentState(postUrl, cid, '', key, acc, url, { author: item.author, accounts: item.accounts, pub: item.pub })).r
  }
  let post: any = null
  const pj = await call('reddit.post', { url: postUrl }, key, acc)
  if (pj) { const po = postObj(pj); post = po ? normPost(po) : null }
  if (!post || !post.title) { post = (await commentsOf(postUrl, key, acc, 1)).post }
  if (!post || !post.title) return { s: 'unknown', why: 'the post was not in the API answer' }
  const seen = postSeen(post), gone = seen === 'removed'
  if (seen === 'unknown') return { s: 'unknown', why: 'the profile that posted it is deleted and the API gave no text: the page is opened to see it' }
  return { s: gone ? 'removed' : 'live', score: post.score, replies: post.num_comments, title: post.title, snip: gone ? null : snip(post.selftext), via: 'api', why: gone ? 'shown as [removed] (the post)' : '' }
}

// true when the reply is simply "nothing found" (an empty list, or found:false), not a reply in an unknown form
function emptyList(j: any): boolean {
  const o = j && (j.output ?? j)
  if (isObj(o) && (o.found === false || o.count === 0 || o.total === 0)) return true
  let hit = false
  const walk = (n: any, d: number) => { if (hit || !n || typeof n !== 'object' || d > 4) return; if (Array.isArray(n)) { if (!n.length) hit = true; return } for (const k of Object.keys(n)) walk(n[k], d + 1) }
  walk(o, 0)
  return hit
}

// ---------- the function ----------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const key = Deno.env.get('ANYAPI_KEY') || ''
    let b: any = {}
    try { b = await req.json() } catch { /* empty */ }
    const op = String(b.op || '')
    // who is calling: a signed-in team member (the website), the report worker (service key), or a checker (checker key, only to check links)
    const auth = req.headers.get('Authorization') || ''
    const token = auth.replace(/^Bearer\s+/i, '')
    let who = ''
    let memberDb: any = null
    if (await isService(token)) who = 'worker'
    else if (op === 'check' && (await checkerOk(req.headers.get('x-checker-key') || ''))) who = 'checker'
    // A shared work link (no sign-in): the same checks, only for the work of that one brand.
    let openBrand = ''
    if (!who && b.tok && ['checksave', 'linkkind'].includes(op)) {
      try {
        const svcT = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
        const br = await svcT.from('brands').select('id, access, status').eq('open_token', String(b.tok).slice(0, 200)).maybeSingle()
        if (br.data && br.data.access === 'open' && br.data.status === 'live') { openBrand = String(br.data.id); who = 'open' }
      } catch { /* not a valid link */ }
      if (!who) return out({ ok: false, code: 'not_allowed', message: 'This work link is not valid any more.' }, 403)
    }
    if (!who) {
      const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
      const u = await sb.auth.getUser()
      if (u.error || !u.data.user) return out({ ok: false, code: 'not_signed_in', message: 'Sign in again, then retry.' }, 401)
      const st = await sb.rpc('is_staff')
      if (!st.error && st.data === true) who = 'staff'
      else {
        // Team members (role "member") may check links with the Reddit API exactly like the admin does,
        // but only work they can see themselves. Searching (which spends more credit) stays for admins and managers.
        const svc0 = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
        let pr: any = { data: null }
        try { pr = await svc0.from('profiles').select('role, status').eq('id', u.data.user.id).maybeSingle() } catch { /* not allowed */ }
        const okMember = !!(pr.data && pr.data.status === 'active' && ['member', 'manager', 'supermanager', 'admin'].includes(String(pr.data.role)))
        if (!okMember || !['check', 'checksave', 'linkkind', 'ping', 'img'].includes(op)) return out({ ok: false, code: 'not_allowed', message: 'Only team members can use the Reddit API.' }, 403)
        who = 'member'
        memberDb = sb
      }
    }

    if (op === 'ping') return out({ ok: true, key_set: !!key })
    if (op === 'img') { // pictures for the PDFs: the browser may not copy pictures from other sites, so this fetches them (no API credit used)
      const urls = (Array.isArray(b.urls) ? b.urls : []).map((u: any) => String(u || '').replace(/&amp;/g, '&')).slice(0, 4)
      const got = await Promise.all(urls.map(async (u: string) => {
        try {
          const h = new URL(u).hostname
          if (!/^https:/i.test(u) || /^(localhost|.*\.local|.*\.internal|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(h) || /supabase\.(co|in)$/i.test(h)) return { url: u, err: 'not a picture site' }
          const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 12000)
          try {
            const r = await fetch(u, { signal: ac.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' } })
            const ct = (r.headers.get('content-type') || '').split(';')[0].trim()
            if (!r.ok) return { url: u, err: 'the site answered ' + r.status }
            if (!/^image\//i.test(ct)) return { url: u, err: 'not a picture' }
            const buf = new Uint8Array(await r.arrayBuffer())
            if (buf.length > 3_000_000) return { url: u, err: 'too big' }
            let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
            return { url: u, data: 'data:' + ct + ';base64,' + btoa(bin) }
          } finally { clearTimeout(tm) }
        } catch (e) { return { url: u, err: String((e as Error).message || e).slice(0, 80) } }
      }))
      return out({ ok: true, images: got })
    }
    if (!key) return out({ ok: false, code: 'no_key', message: 'The Reddit API key is not saved in Supabase yet (secret ANYAPI_KEY).' })

    if (op === 'subsizes') { // how many members each community has (for the "Community size" filter)
      const names = [...new Set((Array.isArray(b.subs) ? b.subs : []).map((x: any) => String(x || '').replace(/^\/?r\//i, '').trim().toLowerCase()).filter((x: string) => /^[a-z0-9_]{2,21}$/.test(x)))].slice(0, 40) as string[]
      const acc = { cost: 0 }, sizes: Record<string, number | null> = {}
      const deepN = (o: any, d = 0): number | null => { if (!o || d > 6) return null; if (Array.isArray(o)) { for (const x of o.slice(0, 5)) { const v = deepN(x, d + 1); if (v != null) return v } return null } if (!isObj(o)) return null
        for (const k of Object.keys(o)) if (/^(subscribers|subscriberCount|subscribers_count|members|memberCount|member_count|subredditSubscribers|subreddit_subscribers|weeklyVisitors_?no)$/i.test(k) && Number.isFinite(Number(o[k])) && Number(o[k]) >= 0 && typeof o[k] !== 'boolean') return Number(o[k])
        for (const k of Object.keys(o)) { const v = deepN(o[k], d + 1); if (v != null) return v } return null }
      const todo = names.filter((n) => { const c = SUBN.get(n); if (c && Date.now() - c.t < 7 * 864e5) { sizes[n] = c.n; return false } return true })
      if (todo.length) {
        if (SUBSKU === undefined) { // find the community-info API on this key once
          SUBSKU = null
          for (const c of ['reddit.subreddit', 'reddit.subreddit_info', 'reddit.subreddit_about', 'reddit.subreddit_details', 'reddit.community', 'reddit.community_info']) { if (await infoOf(c, key)) { SUBSKU = c; break } }
        }
        const one = async (n: string) => {
          let v: number | null = null
          if (SUBSKU) { try { const j = await call(SUBSKU, { subreddit: n, name: n, subredditName: n, subreddit_name: n, community: n, url: 'https://www.reddit.com/r/' + n + '/' }, key, acc); v = deepN(j && (j.output ?? j)) } catch { /* next */ } }
          if (v == null) { try { const j = await call('reddit.search', { query: 'subreddit:' + n, sort: 'new', limit: 3 }, key, acc); v = deepN(j && (j.output ?? j)) } catch { /* none */ } }
          sizes[n] = v; if (v != null) SUBN.set(n, { n: v, t: Date.now() })
        }
        for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(one))
      }
      return out({ ok: true, sizes, cost: acc.cost, via: SUBSKU || 'reddit.search' })
    }
    if (op === 'postimgs') { // the pictures of up to 10 Reddit posts (for PDFs of posts saved before pictures were kept): one small request each
      const urls = (Array.isArray(b.urls) ? b.urls : []).map((u: any) => String(u || '').trim().replace(/^http:/i, 'https:')).slice(0, 10)
      const acc = { cost: 0 }
      const posts = await Promise.all(urls.map(async (u: string) => {
        if (!/^https:\/\/(www\.|old\.|new\.)?reddit\.com\/r\/\w+\/comments\/\w+/i.test(u)) return { url: u, images: [] }
        try { const pj = await call('reddit.post', { url: postBase(u) || u }, key, acc); const po = pj && postObj(pj); return { url: u, images: po ? imagesOf(po) : [] } } catch { return { url: u, images: [] } }
      }))
      return out({ ok: true, posts, cost: acc.cost })
    }
    if (CACHE_MIN[op]) { const hit = await cacheGet(op, b); if (hit) return out(Object.assign({}, hit, { cost: 0, cached: true })) }
    if (op === 'search') {
      const q = String(b.query || '').slice(0, 480).trim()
      if (!q) return out({ ok: false, code: 'bad', message: 'Nothing to search for.' }, 400)
      const input: Record<string, unknown> = { query: q, sort: ['relevance', 'new', 'top', 'hot'].includes(b.sort) ? b.sort : 'relevance' }
      if (['hour', 'day', 'week', 'month', 'year', 'all'].includes(b.timeframe)) input.timeframe = b.timeframe
      if (b.cursor) input.cursor = String(b.cursor).slice(0, 400)
      const dropped = ''
      const r = await run('reddit.search', input, key)
      if (r.status === 402) return out({ ok: false, code: 'no_credit', message: 'The Reddit API wallet is empty. Add credit at getanyapi.com.' })
      if (r.status === 401 || r.status === 403) return out({ ok: false, code: 'bad_key', message: 'AnyAPI did not accept the saved key. Check the ANYAPI_KEY secret.' })
      if (r.status === 429) return out({ ok: false, code: 'busy', message: 'The Reddit API is busy. Try again in a minute.' })
      if (r.status < 200 || r.status >= 300) return out({ ok: false, code: 'upstream', status: r.status, message: 'The Reddit API said: ' + r.text.slice(0, 220) })
      const j = r.json || {}
      const arr = findArray(j, postLike, ['posts', 'results', 'items', 'data', 'output'])
      const posts = arr.filter(isObj).map(normPost).filter((p) => p.id && p.title)
      const cost = Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0
      const res: Record<string, unknown> = { ok: true, posts, next: nextOf(j), cost, dropped }
      if (!posts.length && !emptyList(j)) res.shape = JSON.stringify(j).slice(0, 700) // only when the reply is not simply an empty list
      return out(posts.length ? await cachePut('search', b, res) : res)
    }

    if (op === 'read') { // Reddit search page: one post in full with its comments (replies included)
      const url = String(b.url || '').trim().replace(/^http:/i, 'https:')
      if (!/^https:\/\/(www\.|old\.|new\.)?reddit\.com\/r\/\w+\/comments\/\w+/i.test(url)) return out({ ok: false, code: 'bad', message: 'That is not a Reddit post link.' }, 400)
      const pages = Math.max(1, Math.min(6, Number(b.pages) || 3))
      const acc = { cost: 0 }
      try {
        const pu = postBase(url) || url
        let post: any = null
        { const pj = await call('reddit.post', { url: pu }, key, acc); const po = pj && postObj(pj); if (po) post = normPost(po) }
        const n = post && Number(post.num_comments) || 0
        let g: any = b.deep ? await readDeep(pu, key, acc, n, '', '', Date.now() + 90000) : await commentsOf(pu, key, acc, pages)
        if (!b.deep && n > 0 && !g.comments.length) g = await readDeep(pu, key, acc, n, '', '', Date.now() + 60000) // the post has comments but none came: ask the other sources
        if ((!post || !post.title) && g.post) post = g.post
        if (post && g.post) { if (!post.xpost) post.xpost = g.post.xpost; if (!String(post.selftext || '').trim()) post.selftext = g.post.selftext || '' }
        if (post && post.xpost && !String(post.selftext || '').trim()) { // a shared post: its text is in the first one
          const xj = await call('reddit.post', { url: post.xpost.url }, key, acc); const xo = xj && postObj(xj), x = xo && normPost(xo)
          if (x) { post.selftext = x.selftext || ''; if (!(post.images || []).length) post.images = x.images }
        }
        const res = { ok: true, post: post || null, comments: g.comments, more: !g.done && !(n && g.comments.length >= n * 0.9), total: n, cost: acc.cost }
        return out(post && !(n > 0 && !g.comments.length) ? await cachePut('read', b, res) : res) // comments missing: not kept, so the next read tries again
      } catch (e) { const c = (e as any).code; return out({ ok: false, code: c || 'error', message: (e as Error).message }) }
    }

    if (op === 'csearch') { // Brand mentions: search Reddit COMMENTS directly, if the API offers it (tried once, then remembered)
      const q = String(b.query || '').slice(0, 300).trim()
      if (!q) return out({ ok: false, code: 'bad', message: 'Nothing to search for.' }, 400)
      const input: Record<string, unknown> = { query: q, sort: 'new' }
      if (['hour', 'day', 'week', 'month', 'year', 'all'].includes(b.timeframe)) input.timeframe = b.timeframe
      if (b.cursor) input.cursor = String(b.cursor).slice(0, 400)
      if (!CSKU && CSKU_NO > Date.now() - 6 * 3600e3) return out({ ok: true, unsupported: true, comments: [] })
      const skus = CSKU ? [CSKU] : ['reddit.search_comments', 'reddit.comment_search', 'reddit.comments_search']
      for (const sku of skus) {
        const r = await run(sku, input, key)
        if (r.status === 402) return out({ ok: false, code: 'no_credit', message: 'The Reddit API wallet is empty. Add credit at getanyapi.com.' })
        if (r.status === 401 || r.status === 403) return out({ ok: false, code: 'bad_key', message: 'AnyAPI did not accept the saved key.' })
        if (r.status < 200 || r.status >= 300) continue
        const j = r.json || {}
        CSKU = sku
        const comments = allComments(j).map((c: any) => c)
        // keep where each comment lives, when the answer says it
        const raw = findArray(j, commentLike, ['comments', 'results', 'items', 'data', 'output']).filter(isObj)
        const where: Record<string, any> = {}
        raw.forEach((x: any) => { const id = str(pick(x, ['id', 'commentId', 'name'])).replace(/^t1_/, ''); if (id) where[id] = { permalink: str(pick(x, ['permalink', 'url', 'link', 'commentUrl'])), sub: str(pick(x, ['subreddit', 'subredditName', 'community'])).replace(/^\/?r\//i, ''), post_title: str(pick(x, ['postTitle', 'post_title', 'linkTitle', 'link_title', 'submissionTitle'])), post_url: str(pick(x, ['postUrl', 'post_url', 'linkUrl', 'link_permalink', 'link_url'])) } })
        return out({ ok: true, comments: comments.map((c: any) => ({ ...c, ...(where[c.id] || {}) })), next: nextOf(j), cost: Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0, sku })
      }
      CSKU_NO = Date.now()
      return out({ ok: true, unsupported: true, comments: [] })
    }

    if (op === 'lookup') { // Reddit search > Links: open pasted Reddit links (short or full) and show what they are
      const items = (Array.isArray(b.urls) ? b.urls : []).map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 6)
      if (!items.length) return out({ ok: false, code: 'bad', message: 'Paste at least one Reddit link.' }, 400)
      const acc = { cost: 0 }, results: any[] = [], t0 = Date.now()
      for (const raw of items) {
        if (Date.now() - t0 > 100000) { results.push({ url: raw, s: 'unknown', why: 'not opened this time (busy), try again' }); continue }
        try {
          let u = raw.replace(/^http:/i, 'https:')
          if (!/^https?:\/\//i.test(u)) u = 'https://' + u
          let full = u
          if (isShare(u)) { full = await resolveShare(u); if (!full) { const pu = await postOfShare(u, key, acc); full = pu || '' } }
          const m = full.match(/reddit\.com\/r\/(\w+)\/comments\/(\w+)(?:\/([^/?#]*))?(?:\/(\w+))?/i)
          if (!m) { results.push({ url: raw, s: 'unknown', why: isShare(u) ? 'Reddit would not open this short link' : 'not a Reddit post or comment link' }); continue }
          const pu = 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/'
          const cid = cidOf(full)
          let post: any = null
          { const pj = await call('reddit.post', { url: pu }, key, acc); const po = pj && postObj(pj); if (po) post = normPost(po) }
          if (!cid) {
            if (!post || !post.title) { const g = await commentsOf(pu, key, acc, 1); post = g.post }
            const seen = postSeen(post)
            results.push({ url: raw, full: pu, kind: 'post', post, s: post && post.title ? seen : 'unknown' }); continue
          }
          const st: any = await commentState(pu, cid, '', key, acc, full)
          if (!post || !post.title) post = st.post || post
          const c = st.c ? { id: st.c.id, body: st.c.body, author: st.c.author, score: st.c.score, created_utc: st.c.created_utc } : null
          const s2 = st.found ? st.r.s : /not in the API answer/.test(String(st.r.why || '')) ? 'removed' : 'unknown'
          results.push({ url: raw, full: pu + 'comment/' + cid + '/', kind: 'comment', post, comment: c, s: s2, why: st.found ? '' : st.r.why })
        } catch (e) { const c = (e as any).code; if (c === 'no_credit' || c === 'bad_key') return out({ ok: false, code: c, message: (e as Error).message }); results.push({ url: raw, s: 'unknown', why: String((e as Error).message || e).slice(0, 120) }) }
      }
      return out({ ok: true, results, cost: acc.cost })
    }

    if (op === 'explain') { // "Explain this check": shows exactly what the API gives for one link, step by step
      const url = String(b.url || '').trim()
      const m = url.match(/reddit\.com\/r\/(\w+)\/comments\/(\w+)(?:\/([^/?#]*))?(?:\/(\w+))?/i)
      const acc: any = { cost: 0, log: [] }, rep: Record<string, unknown> = { url }
      try {
        const [ip, ic] = await Promise.all([infoOf('reddit.post', key), infoOf('reddit.post_comments', key)])
        rep.fields = { post: ip ? Object.keys(ip.props) : 'not published', post_comments: ic ? Object.keys(ic.props) : 'not published' }
        if (!m) { rep.note = isShare(url) ? 'short link: ' + ((await resolveShare(url)) || 'Reddit would not open it') : 'not a full Reddit link'; return out({ ok: true, report: rep, cost: acc.cost }) }
        const pu = 'https://www.reddit.com/r/' + m[1] + '/comments/' + m[2] + '/'
        const cid = cidOf(url)
        rep.comment_id = cid || '(none in the link)'
        const pj = await call('reddit.post', { url: pu }, key, acc), po = pj && postObj(pj), post = po ? normPost(po) : null
        rep.post = post ? { title: post.title, num_comments: post.num_comments, removed: post.removed || post.removed_by_category || false, author: post.author } : 'the API did not give the post'
        const j1 = await call('reddit.post_comments', { url: pu }, key, acc)
        const c1 = j1 ? allComments(j1) : []
        rep.page1 = j1 ? { answer_keys: Object.keys(j1).slice(0, 8), output_keys: isObj(j1.output) ? Object.keys(j1.output).slice(0, 8) : null, comments: c1.length, with_id: c1.filter((c: any) => c.id).length, first_ids: c1.slice(0, 8).map((c: any) => c.id || '(no id)'), next_page: nextOf(j1) ? 'yes' : 'no', has_ours: cid ? c1.some((c: any) => c.id === cid) : null } : 'no answer'
        const raw = j1 ? findArray(j1, commentLike, ['comments', 'results', 'items', 'data', 'output']).filter(isObj)[0] : null
        if (raw) rep.first_comment_raw = JSON.stringify(raw).slice(0, 700)
        if (j1 && nextOf(j1)) { const j2 = await call('reddit.post_comments', { url: pu, cursor: nextOf(j1) }, key, acc); const c2 = j2 ? allComments(j2) : []; const s1 = new Set(c1.map((c: any) => c.id)); rep.page2 = j2 ? { comments: c2.length, new: c2.filter((c: any) => c.id && !s1.has(c.id)).length, next_page: nextOf(j2) ? 'yes' : 'no' } : 'no answer' }
        if (cid) { const st: any = await commentState(pu, cid, '', key, acc, url); rep.verdict = st.found ? (st.r.s === 'live' ? 'LIVE (found)' : 'DELETED (found as [removed]/[deleted])') : st.r.why }
      } catch (e) { rep.error = String((e as Error).message || e) }
      rep.steps = acc.log
      return out({ ok: true, report: rep, cost: acc.cost })
    }

    // ================= Other sites (LinkedIn, X, YouTube, Facebook) through the same AnyAPI key =================
    if (op === 'catalog') { // which APIs the key has for one site, with the fields each one needs
      const site = String(b.site || '').toLowerCase()
      const words: Record<string, string[]> = { linkedin: ['linkedin'], x: ['twitter', 'tweet', 'x.', 'x_', 'x-'], youtube: ['youtube'], facebook: ['facebook', 'fb.', 'fb_'] }
      const W = words[site]; if (!W) return out({ ok: false, code: 'bad', message: 'Unknown site.' }, 400)
      const seen = new Map<string, any>()
      const grab = (j: any) => {
        const arr = findArray(j, (o: any) => !!pick(o, ['sku', 'slug', 'id', 'name', 'key']) && (typeof pick(o, ['sku', 'slug', 'id', 'name', 'key']) === 'string'), ['apis', 'data', 'items', 'results', 'list'])
        arr.filter(isObj).forEach((o: any) => {
          const sku = str(pick(o, ['sku', 'slug', 'id', 'key', 'name'])), label = str(pick(o, ['title', 'name', 'displayName', 'label'])) || sku
          const hay = (sku + ' ' + label + ' ' + str(pick(o, ['provider', 'category', 'platform', 'group']))).toLowerCase()
          if (sku && W.some((w) => hay.includes(w) || sku.toLowerCase().startsWith(w))) seen.set(sku, { sku, label, about: str(pick(o, ['description', 'summary', 'about'])).slice(0, 200), price: pick(o, ['price', 'pricePer1k', 'costPer1k', 'price_per_1k']) ?? null })
        })
      }
      const qs = site === 'x' ? ['twitter', 'x'] : [site]
      for (const q of qs) for (const u of [API_INFO.replace(/\/$/, '') + '?q=' + q, API_INFO.replace(/\/$/, '') + '?search=' + q, API_INFO.replace(/\/$/, '') + '?platform=' + q, API_INFO.replace(/\/$/, '') + '?limit=1000']) {
        try { const r = await fetch(u, { headers: { Authorization: 'Bearer ' + key } }); if (r.ok) grab(await r.json().catch(() => null)) } catch { /* next */ }
        if (seen.size >= 3 && !u.includes('limit=1000')) break
      }
      const list = [...seen.values()].slice(0, 60)
      await Promise.all(list.map(async (x) => { const i = await infoOf(x.sku, key); x.fields = i ? Object.keys(i.props) : null; x.required = i ? i.required : []; x.enums = i ? Object.fromEntries(Object.entries(i.props).filter(([, v]: any) => Array.isArray(v && v.enum)).map(([k, v]: any) => [k, v.enum.slice(0, 20)])) : {} }))
      return out({ ok: true, site, apis: list })
    }
    if (op === 'srun') { // run one API of LinkedIn, X, YouTube or Facebook and read its answer
      const sku = String(b.sku || '')
      if (!/^(linkedin|twitter|tweet|x|youtube|yt|facebook|fb)[._-]/i.test(sku)) return out({ ok: false, code: 'bad', message: 'Only LinkedIn, X, YouTube and Facebook APIs can be used here.' }, 400)
      const input = isObj(b.input) ? b.input : {}
      const r = await run(sku, input, key)
      if (r.status === 402) return out({ ok: false, code: 'no_credit', message: 'The AnyAPI wallet is empty. Add funds at getanyapi.com.' })
      if (r.status === 401 || r.status === 403) return out({ ok: false, code: 'bad_key', message: 'AnyAPI did not accept the saved key.' })
      if (r.status < 200 || r.status >= 300) return out({ ok: false, code: 'api_error', status: r.status, message: 'The ' + sku + ' API answered ' + r.status + ': ' + String(r.text || '').replace(/\s+/g, ' ').slice(0, 200) })
      const j = r.json || {}
      return out({ ok: true, items: anyItems(j), comments: anyComments(j), transcript: anyTranscript(j), next: nextOf(j), keys: Object.keys((j && (j.output && isObj(j.output) ? (isObj(j.output.data) ? j.output.data : j.output) : j)) || {}).slice(0, 12), cost: Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0 })
    }

    if (op === 'diag') { // shows what AnyAPI says about its fields and one tiny test search (about 0.04 cent)
      const lines: string[] = []
      for (const sku of ['reddit.search', 'reddit.post_comments', 'reddit.post']) {
        const info = await infoOf(sku, key)
        lines.push(sku + ': ' + (info ? 'fields ' + Object.keys(info.props).join(', ') + (info.required.length ? ' (needs ' + info.required.join(', ') + ')' : '') : 'field list not available (plain names are used)'))
      }
      const r = await run('reddit.search', { query: 'shopify', sort: 'relevance' }, key)
      const j = r.json || {}
      const posts = findArray(j, postLike, ['posts', 'results', 'items', 'data', 'output']).filter(isObj).map(normPost).filter((p) => p.id && p.title)
      lines.push('test search: HTTP ' + r.status + ', ' + posts.length + ' posts read' + (posts[0] ? ' (first: ' + String(posts[0].title).slice(0, 60) + ')' : ''))
      if (!posts.length) lines.push('reply: ' + r.text.slice(0, 500))
      const count = async (q: string) => { const x = await run('reddit.search', { query: q, sort: 'relevance' }, key); const ps = findArray(x.json || {}, postLike, ['posts', 'results', 'items', 'data', 'output']).filter(isObj).map(normPost).filter((p) => p.id && p.title); return { st: x.status, ps } }
      const a = await count('("shopify seo" OR "shopify apps")')
      lines.push('groups with OR: HTTP ' + a.st + ', ' + a.ps.length + ' posts')
      const c = await count('seo subreddit:shopify')
      const inSub = c.ps.filter((p) => String(p.subreddit).toLowerCase() === 'shopify').length
      lines.push('only one community: HTTP ' + c.st + ', ' + c.ps.length + ' posts, ' + inSub + ' of them in r/shopify')
      return out({ ok: true, text: lines.join('\n') })
    }

    if (op === 'check') { // live or deleted for up to 20 links at once. "unknown" means: ask Reddit the old way instead
      const items = Array.isArray(b.items) ? b.items.slice(0, 20) : []
      const acc = { cost: 0 }
      const results: any[] = new Array(items.length)
      let fatal: { code: string; message: string } | null = null, idx = 0
      const t0 = Date.now()
      const wk = async () => {
        while (!fatal) {
          const i = idx++
          if (i >= items.length) return
          if (Date.now() - t0 > 100000) { results[i] = { s: 'unknown', why: 'not checked this time (busy), it is tried again soon' }; continue }
          try {
            const it = { ...(items[i] || {}) }
            if (it.kind === 'comment' && it.brand && !it.accounts) try { const svc2 = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!); const q = await svc2.from('pieces').select('author').eq('brand_id', String(it.brand)).not('author', 'is', null).limit(200); it.accounts = q.error ? [] : [...new Set(((q.data || []) as any[]).map((x) => String(x.author || '')).filter(Boolean))].slice(0, 6) } catch { it.accounts = [] }
            if (it.pub && typeof it.pub === 'string') it.pub = Math.floor(new Date(it.pub).getTime() / 1000)
            results[i] = await checkOne(String(it.url || ''), it.kind === 'comment' ? 'comment' : 'post', key, acc, it)
          }
          catch (e) {
            const c = (e as any).code
            if (c === 'no_credit' || c === 'bad_key') { fatal = { code: c, message: (e as Error).message }; return }
            results[i] = { s: 'unknown', why: String((e as Error).message || e).slice(0, 100) }
          }
        }
      }
      await Promise.all([wk(), wk(), wk()])
      if (fatal) return out({ ok: false, code: (fatal as any).code, message: (fatal as any).message })
      return out({ ok: true, results: results.map((r) => r || { s: 'unknown', why: 'not checked' }), cost: acc.cost })
    }

    if (op === 'linkkind') { // before "Done": is this link a post or a comment? (short links are opened or looked up by their words)
      const pid = String(b.pid || ''), raw = String(b.url || '').trim().replace(/^http:/i, 'https:')
      if (!/^[0-9a-f-]{36}$/i.test(pid) || !raw) return out({ ok: false, code: 'bad', message: 'Nothing to check.' }, 400)
      const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
      if (memberDb) { const vis = await memberDb.from('pieces').select('id').in('id', [pid]); if (!((vis.data || []) as any[]).length) return out({ ok: false, code: 'not_allowed', message: 'This work is not on your page.' }, 403) }
      const got = await svc.from('pieces').select('kind, body, ptitle, brand_id, tasks(thread)').in('id', [pid])
      const p: any = got.data && got.data[0]
      if (!p || (openBrand && String(p.brand_id) !== openBrand)) return out({ ok: false, code: 'bad', message: 'That task was not found.' }, 400)
      const want = p.kind === 'comment' ? 'comment' : 'post'
      const kindOf = (u: string) => /reddit\.com\/r\/[^/]+\/comments\/[a-z0-9]+\/[^/?#]*\/[a-z0-9]+/i.test(u) ? 'comment' : /reddit\.com\/r\/[^/]+\/comments\/[a-z0-9]+/i.test(u) ? 'post' : ''
      const direct = kindOf(raw)
      if (direct) return out({ ok: true, kind: direct, want, full: null })
      if (!isShare(raw)) return out({ ok: true, kind: 'bad', want, full: null })
      const acc = { cost: 0 }
      const full = await resolveShare(raw)
      if (full && (kindOf(full) === 'comment' || want === 'post')) return out({ ok: true, kind: kindOf(full), want, full, cost: acc.cost })
      try {
        if (want === 'comment') { // Reddit would not open it (or gave only the post): find the comment by its words under the task's post
          const pu = (full && postBase(full)) || await postOfShare(str(p.tasks && p.tasks.thread), key, acc)
          if (pu && p.body) {
            const st = await commentState(pu, '', str(p.body), key, acc)
            if (st.found) return out({ ok: true, kind: 'comment', want, full: pu + 'comment/' + st.id + '/', cost: acc.cost })
          }
          return out({ ok: true, kind: full ? 'post' : 'unknown', want, full: null, cost: acc.cost })
        }
        const pu = await postOfShare(raw, key, acc)
        if (pu) return out({ ok: true, kind: 'post', want, full: pu, cost: acc.cost })
      } catch (e) { const c = (e as any).code; if (c === 'no_credit' || c === 'bad_key') return out({ ok: false, code: c, message: (e as Error).message }) }
      return out({ ok: true, kind: 'unknown', want, full: null, cost: acc.cost })
    }

    if (op === 'checksave') { // check saved work by its id and save the answer at once (team members' "Check again", the same way for everyone)
      const pids = (Array.isArray(b.pids) ? b.pids : []).map((x: any) => String(x)).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10)
      if (!pids.length) return out({ ok: false, code: 'bad', message: 'Nothing to check.' }, 400)
      const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
      let allowed = pids
      if (memberDb) { // a team member: only the work they can see on their own page
        const vis = await memberDb.from('pieces').select('id').in('id', pids)
        allowed = ((vis.data || []) as any[]).map((x) => String(x.id))
        if (!allowed.length) return out({ ok: false, code: 'not_allowed', message: 'This work is not on your page.' }, 403)
      }
      const got = await svc.from('pieces').select('*, tasks(thread)').in('id', allowed)
      if (b.author && pids.length === 1 && /^[\w-]{3,20}$/.test(String(b.author).replace(/^u\//i, ''))) { await svc.from('pieces').update({ author: String(b.author).replace(/^u\//i, '') }).eq('id', pids[0]); ((got.data || []) as any[]).forEach((x) => { x.author = String(b.author).replace(/^u\//i, '') }) }
      if (got.error) return out({ ok: false, code: 'error', message: got.error.message })
      if (openBrand) got.data = ((got.data || []) as any[]).filter((x) => String(x.brand_id) === openBrand)
      const acc = { cost: 0 }, OFF = [1, 30, 60, 480], DAY = 864e5, results: any[] = []
      // links older than a week are checked every 2 days (to save API credit); newer ones once a day
      const EVERY = (p: any) => (p.published_at && Date.now() - new Date(p.published_at).getTime() > 7 * DAY ? 2 * DAY : DAY)
      const goneRun = (h: any[]) => { let n = 0; for (let i = h.length - 1; i >= 0 && h[i].s === 'removed'; i--) n++; return n }
      const unsureRun = (h: any[]) => { let n = 0; for (let i = h.length - 1; i >= 0 && (h[i].s === 'error' || h[i].s === 'checking' || /^no proof/.test(String(h[i].m || ''))); i--) n++; return n }
      const acctCache: Record<string, string[]> = {}
      const acctsOf = async (bid: string): Promise<string[]> => { if (!bid) return []; if (acctCache[bid]) return acctCache[bid]; try { const q = await svc.from('pieces').select('author').eq('brand_id', bid).not('author', 'is', null).order('published_at', { ascending: false }).limit(200); const L = q.error ? [] : [...new Set(((q.data || []) as any[]).map((x) => String(x.author || '')).filter(Boolean))].slice(0, 6); acctCache[bid] = L; return L } catch { return (acctCache[bid] = []) } }
      const t0 = Date.now()
      for (const p of (got.data || []) as any[]) {
        if (!p.url || p.status === 'todo') { results.push({ id: p.id, s: 'skipped' }); continue }
        if (Date.now() - t0 > 95000) { results.push({ id: p.id, s: 'unknown', why: 'not checked this time (busy), it is tried again soon' }); continue }
        let r: any
        try { r = await checkOne(String(p.url), p.kind === 'comment' ? 'comment' : 'post', key, acc, { post: p.tasks && p.tasks.thread, body: p.body, author: p.author || '', accounts: p.kind === 'comment' ? await acctsOf(String(p.brand_id || '')) : [], pub: p.published_at ? Math.floor(new Date(p.published_at).getTime() / 1000) : 0 }) }
        catch (e) { const c = (e as any).code; if (c === 'no_credit' || c === 'bad_key') return out({ ok: false, code: c, message: (e as Error).message }); r = { s: 'unknown', why: String((e as Error).message || e).slice(0, 100) } }
        const now = Date.now(), hist = Array.isArray(p.hist) ? p.hist : []
        let s = r.s
        if (s === 'unknown' && /not in the API answer/.test(String(r.why || ''))) s = 'removed' // the whole post was read and it is not there
        let upd: Record<string, unknown>
        if (s === 'live' || s === 'removed') {
          const stage = (p.stage || 0) + 1, pub = new Date(p.published_at || now).getTime()
          upd = {
            status: s, stage, hist: [...hist, { t: now, s, m: (s === 'removed' && r.why ? 'api: ' + String(r.why).slice(0, 300) : String(r.via || 'api')) }].slice(-400),
            ...(r.author && !p.author ? { author: r.author } : {}),
            score: r.score ?? p.score, replies: r.replies ?? p.replies, title: r.title || p.title,
            ...(r.snip ? { snip: r.snip } : {}), ...(r.resolved ? { url: r.resolved } : {}),
            last_check: new Date(now).toISOString(),
            next_check: s === 'removed' ? (goneRun(hist) >= 3 ? null : new Date(now + EVERY(p)).toISOString()) : new Date(stage < OFF.length ? pub + OFF[stage] * 60000 : now + EVERY(p)).toISOString(),
          }
          // the status saved is always THE answer of the shared rule (a page check is not overwritten by this check)
          const fin = truthOf(upd.hist, p.published_at, now).s
          if (fin !== s) { upd.status = fin; r = { ...r, via: (fin === 'checking' ? 'not sure: the page view and Reddit\'s data disagree, the page is opened again shortly' : 'the page check stands') } }
          s = fin
          if (/profile/.test(String(r.via || '')) && askPage(hist, now)) upd.confirm_at = new Date(now).toISOString()
        } else {
          // no proof this time: still a definite answer (the last proven one, see lastProven). Checked again in
          // 1 hour, 6 hours, then once a day; a Deleted one with no proof for 14 days is not checked any more.
          const fb = lastProven(hist, p.published_at), k = unsureRun(hist), wait = [60, 360][k] !== undefined ? [60, 360][k] * 60000 : EVERY(p)
          const stale = fb === 'removed' && k >= 16
          upd = { status: fb, hist: [...hist, { t: now, s: fb, m: 'no proof this time, so the last proven answer is kept (' + String(r.why || '').slice(0, 260) + ')' }].slice(-400), last_check: new Date(now).toISOString(), next_check: stale ? null : new Date(now + wait).toISOString(), ...(askPage(hist, now) ? { confirm_at: new Date(now).toISOString() } : {}) }
          s = fb; r = { ...r, via: 'no proof this time (last proven answer kept)' }
        }
        let w = await svc.from('pieces').update(upd).eq('id', p.id)
        if (w.error && ('snip' in upd || 'author' in upd)) { delete upd.snip; delete upd.author; w = await svc.from('pieces').update(upd).eq('id', p.id) }
        results.push({ id: p.id, s, why: r.via && r.via !== 'api' ? r.via + (/^no proof/.test(r.via) && r.why ? ': ' + r.why : '') : '', resolved: r.resolved || null })
      }
      return out({ ok: true, results, cost: acc.cost })
    }

    if (op === 'comments' || op === 'card') {
      const url = String(b.url || '').trim()
      if (!/^https:\/\/(www\.|old\.)?reddit\.com\/r\/\w+\/comments\/\w+/i.test(url)) return out({ ok: false, code: 'bad', message: 'That is not a Reddit post link.' }, 400)
      const want = op === 'card' ? ((String(b.comment || '').match(/\/comments\/\w+\/[^/]*\/(\w+)/) || [])[1] || '') : ''
      let cursor = String(b.cursor || '').slice(0, 400), cost = 0, post: any = null, shape = ''
      const all: any[] = []
      const maxPages = op === 'card' ? 3 : 1
      for (let pg = 0; pg < maxPages; pg++) {
        const input: Record<string, unknown> = { url: url.slice(0, 400) }
        if (cursor) input.cursor = cursor
        const r = await run('reddit.post_comments', input, key)
        if (r.status === 402) return out({ ok: false, code: 'no_credit', message: 'The Reddit API wallet is empty. Add credit at getanyapi.com.' })
        if (r.status === 401 || r.status === 403) return out({ ok: false, code: 'bad_key', message: 'AnyAPI did not accept the saved key. Check the ANYAPI_KEY secret.' })
        if (r.status === 429) return out({ ok: false, code: 'busy', message: 'The Reddit API is busy. Try again in a minute.' })
        if (r.status < 200 || r.status >= 300) return out({ ok: false, code: 'upstream', status: r.status, message: 'The Reddit API said: ' + r.text.slice(0, 220) })
        const j = r.json || {}
        cost += Number(j.costUsd ?? j.cost ?? (j.output && j.output.costUsd)) || 0
        const got = op === 'card' ? allComments(j) : findArray(j, commentLike, ['comments', 'results', 'items', 'data', 'output']).filter(isObj).map(normComment).filter((c) => c.body)
        got.forEach((c) => all.push(c))
        if (!post) {
          const po = postObj(j)
          post = po ? normPost(po) : null
        }
        if (!got.length && pg === 0) shape = JSON.stringify(j).slice(0, 700)
        cursor = nextOf(j)
        if (!cursor || !want || all.some((c) => c.id === want)) break
      }
      const res: Record<string, unknown> = { ok: true, comments: all, post, next: cursor, cost }
      if (op === 'card') {
        // the post itself, if the comments reply did not carry it (a wrong guess costs nothing)
        if (!post || !post.title) {
          try {
            const pr = await run('reddit.post', { url: url.slice(0, 400) }, key)
            if (pr.status >= 200 && pr.status < 300 && pr.json) {
              const one = postObj(pr.json)
              if (one) { post = normPost(one); res.post = post }
              cost += Number(pr.json.costUsd ?? pr.json.cost ?? (pr.json.output && pr.json.output.costUsd)) || 0
              res.cost = cost
            }
          } catch { /* optional */ }
        }
        res.target = want ? all.find((c) => c.id === want) || null : null
        // not in the first pages (Reddit's API often leaves replies out): read the thread deeply, then look on the
        // profile of the account that posted it, so the report can still type it up instead of leaving it out
        if (want && !res.target) {
          try {
            const acc = { cost: 0 }
            const d = await readDeep(url, key, acc, Number(post && post.num_comments) || 0, want, '', Date.now() + 60000)
            if (d.hit) res.target = d.hit
            else {
              let author = ''
              if (b.pid && /^[0-9a-f-]{36}$/i.test(String(b.pid))) { const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!); const q = await svc.from('pieces').select('author').eq('id', String(b.pid)).maybeSingle(); author = String((q.data as any)?.author || '') }
              const st: any = await commentState(url.replace(/(\/comments\/\w+\/).*/, '$1'), want, '', key, acc, String(b.comment || ''), { author })
              if (st.found && st.r && st.r.s === 'live' && st.r.snip) res.target = { id: want, body: st.r.snip, author: st.r.author || author, score: st.r.score, created_utc: 0, from: 'profile' }
              if (st.found && st.r && st.r.s === 'removed') res.gone = true
            }
            cost += acc.cost; res.cost = cost
          } catch (e) { const c = (e as any).code; if (c === 'no_credit' || c === 'bad_key') return out({ ok: false, code: c, message: (e as Error).message }) }
        }
      }
      if (!all.length) res.shape = shape
      return out(res)
    }

    return out({ ok: false, code: 'bad', message: 'Unknown request.' }, 400)
  } catch (e) {
    return out({ ok: false, code: 'error', message: String((e as Error).message || e).slice(0, 200) }, 500)
  }
})
