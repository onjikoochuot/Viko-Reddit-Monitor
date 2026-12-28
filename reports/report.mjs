// Viko "Make reports" worker for GitHub Actions.
// Takes the next waiting report from Supabase, re-checks every post and comment on Reddit (through your mobile proxy),
// takes screenshots, highlights your brand word in yellow, builds the PDF and saves it back for the website to download.
// No secrets live in this file: they come from GitHub Secrets.
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Settings file for running on your own computer (settings.env next to this file). Not used on GitHub.
const HERE = path.dirname(fileURLToPath(import.meta.url));
for (const f of ['settings.env', '.env']) {
  try {
    for (const line of fs.readFileSync(path.join(HERE, f), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith('#') && m[2] !== '' && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}
import { chromium } from 'playwright';
import * as RULES from './rules.js';
import * as PDF from './pdf.js';
const { groupItems, headings, counts } = RULES;

const SB = process.env.SB_URL || 'https://fkrgiaeglingmogcsyik.supabase.co';
const SERVICE = process.env.SUPABASE_SERVICE_KEY || '';     // secret: GitHub Secret SUPABASE_SERVICE_KEY
let PROXY = process.env.PROXY_URL || '';                    // secret: socks5h://user:pass@host:port (dropped for this run if it does not work)
let ROTATE = process.env.ROTATE_URL || '';                // secret (optional): the "Rotate IP" link
const COOKIE = process.env.REDDIT_COOKIE || '';             // optional secret
const BASE = (process.env.REDDIT_BASE || 'https://www.reddit.com').replace(/\/+$/, '');
const OLD = (process.env.OLD_BASE || 'https://old.reddit.com').replace(/\/+$/, '');
const GAP_MS = +process.env.GAP_MS || 900;
const ONLY = process.env.REPORT_ID || '';
const UA_CURL = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// the pictures of a Reddit post (main image, gallery, link preview), largest size, at most 8
const rdImgs = (p) => { if (!p) return []; if (Array.isArray(p.images)) return p.images.slice(0, 8); const o = [], k = new Set(); const add = (u) => { u = String(u || '').replace(/&amp;/g, '&'); if (!/^https:\/\//.test(u)) return; const b = u.split('?')[0].split('/').pop(); if (k.has(b)) return; k.add(b); o.push(u); };
  try { ((p.preview && p.preview.images) || []).forEach((i) => add(i.source && i.source.url)); Object.values(p.media_metadata || {}).forEach((m) => add(m && m.s && (m.s.u || m.s.gif))); const d = p.url_overridden_by_dest || ''; if (/\.(jpe?g|png|webp)(\?|$)/i.test(d) || /^https:\/\/i\.(redd\.it|imgur\.com)\//.test(d)) add(d); } catch {}
  return o.slice(0, 8); };
const picsHtml = (u) => { u = (u || []).filter((x) => /^https:\/\//.test(x)).slice(0, 4); return u.length ? '<div class="pics">' + u.map((x) => '<img src="' + esc(x) + '" onerror="this.remove()">').join('') + '</div>' : ''; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const LOCAL = process.env.LOCAL === '1';           // 1 = run on your own computer in your own logged-in Brave
const PROFILE = process.env.PROFILE_DIR || path.join(HERE, 'reports_profile');
function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;
  const c = ['C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/usr/bin/brave-browser'];
  return c.find((x) => x && fs.existsSync(x)) || '';
}
function findPdfBrowser() { // only used to turn the finished page into a PDF, so any Chromium browser will do (Edge is on every Windows PC)
  if (process.env.PDF_BROWSER_PATH) return process.env.PDF_BROWSER_PATH;
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const c = [];
  pf.forEach((b) => { c.push(path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe')); });
  c.push('/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  return c.find((x) => x && fs.existsSync(x)) || findBrowser();
}
const killTree = (child) => { try { if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {}); else child.kill('SIGKILL'); } catch {} };
// Starts the real browser like a person would (no automation flags) and only then connects to it, so Reddit sees a genuine Brave.
async function openOwnBrowser({ exe, profile, headless = false, url = 'about:blank' }) {
  const port = 9300 + Math.floor(Math.random() * 600);
  const args = ['--remote-debugging-port=' + port, '--remote-allow-origins=*', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--window-size=1250,1500']
    .concat(headless ? ['--headless=new'] : []).concat(process.env.EXTRA_ARGS ? process.env.EXTRA_ARGS.split(' ') : []).concat([url]);
  log('starting the browser:', exe);
  const child = spawn(exe, args, { stdio: 'ignore' });
  let exited = null, startErr = null;
  child.on('error', (e) => { startErr = e; log('could not start the browser:', e.message); });
  child.on('exit', (code) => { exited = code; });
  let up = false;
  for (let i = 0; i < 160 && !up; i++) {
    try { up = (await fetch('http://127.0.0.1:' + port + '/json/version')).ok; } catch {}
    if (!up) { if (startErr || exited !== null) break; await sleep(500); }
  }
  if (!up) {
    killTree(child);
    const why = startErr ? 'Windows could not open it (' + startErr.message + '). Check BROWSER_PATH in settings.env.'
      : exited !== null ? 'It closed straight away (code ' + exited + '). This almost always means another Brave window is already using the reports profile. Close it (also check near the clock) and try again.'
      : 'It opened but did not answer in 80 seconds.';
    throw new Error('The browser did not start. ' + why);
  }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  return { browser, child };
}
if (!SERVICE && !process.argv.includes('--login')) { console.error('SUPABASE_SERVICE_KEY is missing. On GitHub it is a Secret; on your computer it goes in settings.env.'); process.exit(1); }

/* ---------------- Supabase (REST, with the service key) ---------------- */
async function sb(path, { method = 'GET', body, headers = {}, raw } = {}) {
  let r;
  for (let a = 0; ; a++) { // a short network blip is tried again (3 times), instead of losing the update
    try {
      r = await fetch(SB + path, {
        method, body: raw ? body : body ? JSON.stringify(body) : undefined,
        headers: { apikey: SERVICE, ...(SERVICE.startsWith('eyJ') ? { Authorization: 'Bearer ' + SERVICE } : {}), ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers },
      });
      if (r.status >= 500 && a < 3) { await sleep(2000 * (a + 1)); continue; }
      break;
    } catch (e) { if (a >= 3) throw e; await sleep(2000 * (a + 1)); }
  }
  const t = await r.text();
  if (!r.ok) throw new Error('db ' + r.status + ' ' + t.slice(0, 200));
  try { return t ? JSON.parse(t) : null; } catch { return t; }
}
/* What the report saw on Reddit's public page is written back to the link in the app, so the app and the report agree.
   (Reddit shows a removed comment as normal to its own author, so the website's checker can keep "live" when it has no
   proof; the report looks as a logged-out visitor.) "shown as [" counts as proof for the checker, so it is not undone. */
const proofDone = new Set();
// Only called with real proof: the exact comment/post seen with its words by a logged-out visitor (live), or shown as
// [removed]/[deleted] to a logged-out visitor or in the API (removed). "Not sure" is never written back.
// how: 'page' = seen by opening the link as a logged-out visitor (THE deciding answer), 'api' = Reddit's data feed.
async function prove(url, s, why, pieceId, score, how = 'page') {
  try {
    if (!url || (s === 'live' && LOCAL)) return; // on your own logged-in browser, your own removed comments look live
    const id = RULES.commentIdOf(url) || RULES.postIdOf(url); if (!id || proofDone.has(id + s)) return; proofDone.add(id + s);
    const sel = '/rest/v1/pieces?select=id,url,status,hist,published_at,score';
    const rows = pieceId && /^[0-9a-f-]{36}$/i.test(pieceId) ? await sb(sel + '&id=eq.' + pieceId) : await sb(sel + '&url=ilike.*' + encodeURIComponent(id) + '*&limit=5');
    for (const r of rows || []) {
      if (!(pieceId && r.id === pieceId) && (RULES.commentIdOf(r.url) || RULES.postIdOf(r.url)) !== id) continue; // a short link saved in the app still matches by its id
      const tr = RULES.truthOfPiece(r), fresh = s === 'live' && score != null && Number.isFinite(+score) && +score !== r.score;
      const hist0 = Array.isArray(r.hist) ? r.hist : [], lastStrong = [...hist0].reverse().find((e) => RULES.isStrong(e));
      const known = how === 'page' ? !!(lastStrong && lastStrong.s === s && Date.now() - (+lastStrong.t || 0) < 864e5) : tr.s === s && tr.proven;
      if (known) { if (fresh) await sb('/rest/v1/pieces?id=eq.' + r.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { score: +score } }); continue; } // the upvotes seen now
      const w = String(why || '').replace(/checked on the page/gi, 'seen on the page').replace(/^logged-out view:\s*/, '').slice(0, 140);
      const t = Date.now(), msg = how === 'page' ? (s === 'removed' ? 'page check: shown as [removed] to a logged-out visitor' + (w ? ' (' + w + ')' : '') : 'page check: seen live by a logged-out visitor')
        : (s === 'removed' ? 'api: shown as [removed] or [deleted] in Reddit\'s data (' + w + ')' : 'api: seen live in Reddit\'s data (report)');
      const nh = [...hist0, { t, s, m: msg }].slice(-400), st = RULES.truthOf(nh, r.published_at, t).s; // the status is always THE answer of the shared rule
      await sb('/rest/v1/pieces?id=eq.' + r.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: st, ...(fresh ? { score: +score } : {}), last_check: new Date(t).toISOString(), hist: nh } });
      log('app updated:', id, '->', st, '(' + how + ')');
    }
  } catch (e) { log('could not update the app for', String(url).slice(-40), String(e.message).slice(0, 100)); }
}
/* The proxy can also be kept in the website's locked settings (app_secret: proxy_url, rotate_url). Those win over the
   GitHub secrets, so a new proxy works at once without touching GitHub. */
const PROXY_ENV = PROXY;
let PROXY_BACKUP = '';
// accepts scheme://host:port:user:pass as well as scheme://user:pass@host:port
export function proxyUrl(v) {
  const t = String(v || '').trim(), m = t.match(/^(\w+):\/\/([^:/@]+):(\d+):([^:@]+):(.+)$/);
  return m ? m[1] + '://' + encodeURIComponent(m[4]) + ':' + encodeURIComponent(m[5]) + '@' + m[2] + ':' + m[3] : t;
}
async function proxySettings() {
  let p = PROXY_ENV;
  try {
    const rows = await sb('/rest/v1/app_secret?select=k,v&k=in.(proxy_url,proxy_url_backup,rotate_url)');
    for (const r of rows || []) { if (r.k === 'proxy_url' && r.v) p = String(r.v).trim(); if (r.k === 'proxy_url_backup' && r.v) PROXY_BACKUP = String(r.v).trim(); if (r.k === 'rotate_url' && r.v) ROTATE = String(r.v).trim(); }
  } catch (e) { log('proxy settings not read:', String(e.message).slice(0, 100)); }
  PROXY = proxyUrl(p); PROXY_BACKUP = proxyUrl(PROXY_BACKUP);
}
/* the notification bell on the website */
async function alertSet(key, title, detail, level = 'problem') { try { await sb('/rest/v1/rpc/rm_alert', { method: 'POST', body: { p_key: key, p_level: level, p_title: title, p_detail: String(detail || '').slice(0, 1400) } }); } catch {} }
async function alertOk(key) { try { await sb('/rest/v1/rpc/rm_alert_ok', { method: 'POST', body: { p_key: key } }); } catch {} }
// Every update also says "still working" (heartbeat_at), so a report whose worker died is restarted by the database.
// Columns from newer database updates are dropped if that update was not run yet.
const NEWCOLS = ['retry_local', 'stage', 'detail', 'heartbeat_at', 'partial_path', 'stats', 'attempts'];
const patchJob = async (id, o) => {
  o = { heartbeat_at: new Date().toISOString(), ...o };
  try { return await sb('/rest/v1/report_jobs?id=eq.' + id, { method: 'PATCH', body: o, headers: { Prefer: 'return=minimal' } }); }
  catch (e) {
    if (!NEWCOLS.some((k) => k in o && String(e.message).includes(k))) throw e;
    const rest = { ...o }; NEWCOLS.forEach((k) => delete rest[k]);
    return sb('/rest/v1/report_jobs?id=eq.' + id, { method: 'PATCH', body: rest, headers: { Prefer: 'return=minimal' } });
  }
};

/* ---------------- SOCKS5 relay: Chromium cannot log in to a SOCKS5 proxy, so we do it here ---------------- */
function reader(s) {
  let buf = Buffer.alloc(0), wake = null, err = null;
  const on = (d) => { buf = Buffer.concat([buf, d]); if (wake) wake(); };
  s.on('data', on);
  s.on('error', (e) => { err = e; if (wake) wake(); });
  s.on('close', () => { err = err || new Error('closed'); if (wake) wake(); });
  return {
    async read(n) { while (buf.length < n) { if (err) throw err; await new Promise((r) => { wake = r; }); wake = null; } const o = buf.subarray(0, n); buf = buf.subarray(n); return o; },
    detach() { s.removeListener('data', on); const r = buf; buf = Buffer.alloc(0); return r; },
  };
}
export function startRelay(proxyUrl) {
  const u = new URL(proxyUrl);
  const host = u.hostname, port = +u.port || 1080, user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
  const server = net.createServer(async (c) => {
    let up;
    try {
      c.on('error', () => {});
      const cr = reader(c);
      const g = await cr.read(2); await cr.read(g[1]);
      c.write(Buffer.from([5, 0]));
      const h = await cr.read(4); // ver cmd rsv atyp
      if (h[1] !== 1) { c.end(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0])); return; }
      let addr;
      if (h[3] === 1) addr = Buffer.concat([Buffer.from([1]), await cr.read(4)]);
      else if (h[3] === 3) { const l = await cr.read(1); addr = Buffer.concat([Buffer.from([3]), l, await cr.read(l[0])]); }
      else if (h[3] === 4) addr = Buffer.concat([Buffer.from([4]), await cr.read(16)]);
      else { c.destroy(); return; }
      const dport = await cr.read(2);
      up = net.connect(port, host); up.on('error', () => {}); up.setTimeout(120000, () => up.destroy());
      await new Promise((res, rej) => { up.once('connect', res); up.once('error', rej); });
      const ur = reader(up);
      if (/^https?:$/.test(u.protocol)) { // an HTTP proxy: ask it to open the connection (CONNECT)
        const to = h[3] === 3 ? addr.subarray(2).toString() : h[3] === 1 ? [...addr.subarray(1)].join('.') : '[' + addr.subarray(1).toString('hex').match(/.{4}/g).join(':') + ']';
        const t = to + ':' + dport.readUInt16BE(0);
        up.write('CONNECT ' + t + ' HTTP/1.1\r\nHost: ' + t + '\r\n' + (user ? 'Proxy-Authorization: Basic ' + Buffer.from(user + ':' + pass).toString('base64') + '\r\n' : '') + '\r\n');
        let head = '';
        while (!head.endsWith('\r\n\r\n') && head.length < 8192) head += (await ur.read(1)).toString('latin1');
        if (!/^HTTP\/1\.\d 200/.test(head)) throw new Error('proxy refused the connection');
      } else {
      up.write(Buffer.from([5, 2, 0, 2]));
      const sel = await ur.read(2);
      if (sel[1] === 2) {
        const ub = Buffer.from(user), pb = Buffer.from(pass);
        up.write(Buffer.concat([Buffer.from([1, ub.length]), ub, Buffer.from([pb.length]), pb]));
        const ar = await ur.read(2); if (ar[1] !== 0) throw new Error('proxy login refused');
      } else if (sel[1] !== 0) throw new Error('proxy method refused');
      up.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, dport]));
      const rp = await ur.read(4);
      if (rp[3] === 1) await ur.read(6); else if (rp[3] === 4) await ur.read(18); else { const l = await ur.read(1); await ur.read(l[0] + 2); }
      if (rp[1] !== 0) { c.end(Buffer.from([5, rp[1], 0, 1, 0, 0, 0, 0, 0, 0])); up.destroy(); return; }
      }
      c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      const a = cr.detach(), b = ur.detach();
      if (b.length) c.write(b); if (a.length) up.write(a);
      c.pipe(up); up.pipe(c);
      c.on('close', () => up.destroy()); up.on('close', () => c.destroy());
    } catch (e) { try { c.destroy(); } catch {} try { up && up.destroy(); } catch {} }
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ port: server.address().port, close: () => server.close() })));
}

/* ---------------- HTTP through the proxy with curl (config via stdin so secrets never show in the process list) ---------------- */
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
function curl(url, { json = true, maxTime = 40 } = {}) {
  return new Promise((resolve, reject) => {
    const cfg = ['silent', 'show-error', 'location', 'max-redirs = 5', 'max-time = ' + maxTime,
      PROXY ? 'proxy = ' + q(PROXY) : '', 'user-agent = ' + q(UA_CURL),
      'header = ' + q('Accept: ' + (json ? 'application/json' : '*/*')), 'header = ' + q('Accept-Language: en-US,en;q=0.9'),
      COOKIE && json ? 'header = ' + q('Cookie: ' + COOKIE) : '',
      'write-out = ' + q('__CODE__%{http_code}__URL__%{url_effective}'), 'url = ' + q(url)].filter(Boolean).join('\n');
    const p = execFile('curl', ['-K', '-'], { maxBuffer: 32e6 }, (err, out, serr) => {
      if (err && !out) { const e = new Error('network: ' + (String(serr).trim().split('\n').pop() || err.message)); e.net = 1; return reject(e); }
      const m = out.match(/__CODE__(\d+)__URL__([^\n]*)$/);
      if (!m) { const e = new Error('network: unreadable answer'); e.net = 1; return reject(e); }
      resolve({ status: +m[1], url: m[2], body: out.slice(0, m.index) });
    });
    p.stdin.end(cfg);
  });
}
let lastRotate = 0;
async function rotate() {
  if (!ROTATE || Date.now() - lastRotate < 180000) return false;
  lastRotate = Date.now();
  try { const r = await fetch(ROTATE); log('rotated proxy IP, answer', r.status); if (!r.ok) return false; /* refused: no new IP is coming, so do not wait for one */ } catch (e) { log('rotate failed:', e.message); return false; }
  await sleep(+process.env.ROTATE_WAIT_MS || 25000);
  // the phone behind the proxy takes a while to come back after a new IP: wait until it answers again (up to 90 s more)
  for (let i = 0; i < 9; i++) { try { const r = await curl('https://api.ipify.org', { json: false }); if (r.status === 200 && /\d/.test(r.body)) { log('proxy back with IP', r.body.trim()); break; } } catch {} await sleep(10000); }
  return true;
}

/* ---------------- link helpers ---------------- */
const ids = (u) => { const m = String(u).match(/\/r\/([^/]+)\/comments\/([a-z0-9]+)(?:\/[^/?#]*)?(?:\/([a-z0-9]{4,16}))?/i); return m ? { sub: m[1], post: m[2], slug: m[0] } : null; };
const commentId = (u) => { const p = new URL(u).pathname.split('/').filter(Boolean); const i = p.indexOf('comments'); if (i < 0) return ''; const rest = p.slice(i + 2); // [slug|comment, id?]
  if (rest[0] === 'comment' && rest[1]) return rest[1]; if (rest[1]) return rest[1]; return ''; };
const subOf = (u) => { const m = String(u).match(/\/r\/([^/]+)/i); return m ? m[1] : ''; };
const toBase = (u, base) => base + new URL(u).pathname + (new URL(u).pathname.endsWith('/') ? '' : '/');
const snipOf = (t) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return !t || RULES.textGone(t) ? null : t.slice(0, 300); };

/* ---------------- liveness (JSON, like the checker) ---------------- */
async function getJson(path) {
  const r = await curl(BASE + path + '.json?raw_json=1&limit=1');
  if (r.status === 404) return { gone: 1 };
  if (r.status === 429 || (r.status === 403 && /blocked|too many|rate/i.test(r.body))) { const e = new Error('HTTP ' + r.status); e.slow = 1; throw e; }
  let j = null; try { j = JSON.parse(r.body); } catch {}
  if (!j) { const m = r.body.match(/<title>([^<]{0,50})/i); throw new Error('HTTP ' + r.status + ' got a web page' + (m ? ': ' + m[1].trim() : '')); }
  if (r.status >= 400) throw new Error('HTTP ' + r.status);
  return { j };
}
async function look(url, kind) {
  const res = await getJson(new URL(url).pathname.replace(/\/+$/, ''));
  if (res.gone) return { unknown: true, why: 'Reddit answered 404 (not proof)' }; // a 404 from Reddit is not proof
  const j = res.j;
  if (!Array.isArray(j) || !j[0] || !j[0].data || !j[0].data.children[0]) throw new Error('unexpected answer from Reddit');
  const po = j[0].data.children[0].data;
  if (kind === 'comment') {
    const c = j[1] && j[1].data.children[0];
    if (!c || c.kind !== 't1') return { unknown: true, why: 'the comment was not in the answer' }; // not proof
    const d = c.data;
    const cs = RULES.commentSeen(d.body); if (cs === 'unknown') return { unknown: true, why: 'the comment had no text' };
    const pg = RULES.postSeen(po) === 'removed';
    return { live: cs === 'live' && !pg, why: cs === 'live' && pg ? RULES.POST_GONE_WHY : 'shown as [removed] to a logged-out visitor', title: po.title, text: snipOf(d.body), sub: po.subreddit, score: d.score };
  }
  const seen = RULES.postSeen(po); if (seen === 'unknown') return { unknown: true, why: 'the profile is deleted and there is no text to judge by' };
  return { live: seen === 'live', why: 'shown as [removed] to a logged-out visitor (the post)', title: po.title, text: snipOf(po.selftext), sub: po.subreddit, score: po.score };
}
async function lookRetry(url, kind) {
  for (let a = 0; ; a++) {
    try { return await look(url, kind); }
    catch (e) {
      if (e.slow && a < 2) { if (!(await rotate())) await sleep((+process.env.SLOW_WAIT_MS || 20000) * (a + 1)); continue; }
      throw e;
    }
  }
}
// If Reddit will not answer the quick check, do not give up: the page itself is checked after the screenshot instead.
async function lookSoft(url, kind) {
  try { return await lookRetry(url, kind); }
  catch (e) { if (e.net) throw e; log('quick check unavailable (' + String(e.message).slice(0, 80) + '), will verify on the page'); return { unknown: true }; }
}
// Reddit API first for "is it still live?": one request checks the comment and its post. Anything uncertain falls back to the old way.
let apiLiveUntil = 0;
async function apiLive(items) {
  if (process.env.API_CHECK === '0' || Date.now() < apiLiveUntil) return null;
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 45000);
  try {
    const r = await fetch(SB + '/functions/v1/reddit-api', { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: 'Bearer ' + SERVICE }, // the website's functions read the key from here (new sb_secret_ keys too)
      body: JSON.stringify({ op: 'check', items }) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    if (!j || j.ok !== true || !Array.isArray(j.results)) { apiLiveUntil = Date.now() + 5 * 60000; return null; }
    return j.results;
  } catch { apiLiveUntil = Date.now() + 5 * 60000; return null; }
  finally { clearTimeout(tm); }
}
async function liveCheck(pair) { // -> { lc, lp, viaApi }
  const a = await apiLive([{ url: pair.comment, kind: 'comment', post: pair.post }, { url: pair.post, kind: 'post' }]);
  const conv = (x, kind) => !x || x.s === 'unknown' ? null : { live: x.s === 'live', why: x.s === 'live' ? '' : 'api: ' + (x.why || 'shown as [removed] or [deleted]'), title: x.title, text: x.snip, score: x.score };
  let lc = a && conv(a[0]), lp = a && conv(a[1]);
  const viaApi = !!(lc && lp);
  if (!lc) { lc = LOCAL ? { unknown: true } : await lookSoft(pair.comment, 'comment'); if (!LOCAL) await sleep(GAP_MS); }
  if (lc.live === false) return { lc, lp: lp || { unknown: true }, viaApi };
  if (!lp) { lp = LOCAL ? { unknown: true } : await lookSoft(pair.post, 'post'); if (!LOCAL) await sleep(GAP_MS); }
  return { lc, lp, viaApi };
}
const GONE_TXT = /\[removed\]|\[deleted\]|removed by (?:the )?moderators?|comment (?:removed|deleted)|this (?:comment|post) (?:was|has been) (?:removed|deleted)|post (?:removed|deleted) by/i;
async function resolveShort(url, keepComment = false) { // /r/Sub/s/xxxx -> the real post link (or comment link)
  const r = await curl(BASE + new URL(url).pathname, { json: false });
  const m = ids(r.url);
  if (!m) throw new Error('short link could not be opened');
  const o = new URL(r.url).origin;
  if (keepComment && commentId(r.url)) return o + new URL(r.url).pathname;
  return o + '/r/' + m.sub + '/comments/' + m.post + '/';
}

async function resolveShortInBrowser(page, url, keepComment = false) { // your own browser follows the short link
  await page.goto(BASE + new URL(url).pathname, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  const u = page.url(), m = ids(u);
  if (!m) throw new Error('short link could not be opened');
  const o = new URL(u).origin;
  if (keepComment && commentId(u)) return o + new URL(u).pathname;
  return o + '/r/' + m.sub + '/comments/' + m.post + '/';
}

/* ---------------- screenshots ---------------- */
const CLEAN_CSS = `shreddit-comment shreddit-comment,shreddit-comment [slot="children"],.thing.comment .child{display:none!important}
 shreddit-async-loader[bundlename*="xpromo"],[class*="xpromo"],xpromo-bottom-sheet,#onetrust-consent-sdk,#cmp-app-container,faceplate-dialog,shreddit-scrim,.infobar-toaster-container,#eu-cookie-policy,.cookie-infobar{display:none!important}
 body{overflow:auto!important}`;
async function prep(page) {
  await page.addStyleTag({ content: CLEAN_CSS }).catch(() => {});
  await page.evaluate(() => {
    document.querySelectorAll('button').forEach((b) => { const t = (b.innerText || '').trim().toLowerCase(); if (t === 'accept all' || t === 'accept' || t === 'i agree') { try { b.click(); } catch {} } });
  }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
}
// Reddit puts a sign-up card (and sometimes a picture) and a dimming layer over the page for logged-out visitors.
// The exact post and comment we shoot are marked; any floating layer that is not part of them, and sits over them
// or covers the whole page, is removed before the picture is taken.
async function markKeep(els) {
  for (const el of els) if (el) await el.evaluate((e) => e.setAttribute('data-keep', '1')).catch(() => {});
}
async function clearOverlays(page) {
  return await page.evaluate(() => {
    const SIGNUP = /get started|already have an account|join the reddit|sign up|continue with (google|apple|email)|log in to reddit/i;
    const W = window.innerWidth, H = window.innerHeight;
    const kept = [...document.querySelectorAll('[data-keep]')].map((k) => k.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!kept.length) return 0;
    const overKept = (r) => kept.some((k) => r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top);
    const holdsKept = (e) => e.matches('[data-keep]') || e.closest('[data-keep]') || e.querySelector('[data-keep]') || (e.shadowRoot && e.shadowRoot.querySelector('[data-keep]'));
    const every = (root, out) => { root.querySelectorAll('*').forEach((e) => { out.push(e); if (e.shadowRoot) every(e.shadowRoot, out); }); return out; };
    let n = 0;
    every(document, []).forEach((e) => {
      if (!e.isConnected || e === document.body || e === document.documentElement || holdsKept(e)) return;
      if (!['fixed', 'absolute', 'sticky'].includes(getComputedStyle(e).position)) return;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const covers = r.width >= W * 0.9 && r.height >= H * 0.9, over = overKept(r);
      const signup = SIGNUP.test((e.innerText || '').slice(0, 800));
      const media = e.querySelector('img, video, picture, canvas, svg, lottie-player') !== null;
      if (covers || signup || (over && media)) { e.remove(); n++; }
    });
    return n;
  }).catch(() => 0);
}
function highlightFn(el, words) {
  const esc2 =(w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const list = words.filter(Boolean).sort((a, b) => b.length - a.length).map(esc2);
  if (!list.length) return 0;
  const re = new RegExp('(' + list.join('|') + ')', 'gi'), test = new RegExp('(' + list.join('|') + ')', 'i');
  let n = 0;
  const walk = (root) => {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement && !/^(SCRIPT|STYLE|MARK|NOSCRIPT|TEXTAREA)$/.test(t.parentElement.tagName) && test.test(t.nodeValue)) ? 1 : 2 });
    const arr = []; while (tw.nextNode()) arr.push(tw.currentNode);
    arr.forEach((t) => {
      const s = t.nodeValue, f = document.createDocumentFragment(); let last = 0, m; re.lastIndex = 0;
      while ((m = re.exec(s))) {
        f.appendChild(document.createTextNode(s.slice(last, m.index)));
        const k = document.createElement('mark'); k.style.cssText = 'background:#ffeb3b;color:#000;font-weight:700;padding:0 1px;border-radius:2px'; k.textContent = m[0]; f.appendChild(k); last = m.index + m[0].length; n++;
        if (m[0].length === 0) re.lastIndex++;
      }
      f.appendChild(document.createTextNode(s.slice(last))); t.parentNode.replaceChild(f, t);
    });
    root.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) walk(e.shadowRoot); });
  };
  walk(el); if (el.shadowRoot) walk(el.shadowRoot);
  return n;
}
const DEBUG_DIR = process.env.DEBUG_DIR || 'debug';
const BLOCKED = /blocked by network security|prove your humanity|you['’]ve been blocked|whoa there|verify you are (?:a )?human|are you a human|captcha|too many requests|access denied|log in to continue|sign in to continue|please wait for verification/i;
// Only the EXACT comment counts. (Before, when it was not found the first comment on the page was used: a stranger's
// comment could be screenshotted, and if that one said [removed], ours was wrongly called deleted.)
const LAYOUTS = {
  modern: {
    base: () => BASE,
    post: ['shreddit-post', '[data-testid="post-container"]', 'article'],
    comment: (cid) => [`shreddit-comment[thingid="t1_${cid}"]`, `shreddit-comment[thingid*="${cid}"]`, `shreddit-comment[permalink*="/${cid}/"]`],
  },
  classic: {
    base: () => OLD,
    post: ['#siteTable .thing.link', '.thing.link'],
    comment: (cid) => [`.thing.comment[data-fullname="t1_${cid}"] > .entry`, `.thing.comment[data-fullname="t1_${cid}"]`],
  },
};
const SHOT = { type: 'jpeg', quality: +process.env.JPEG_QUALITY || 78 }; // JPEG keeps the PDF small enough to email
const MAX_SHOT_H = 2600; // a very long post is cut at this height (CSS pixels); the link is in the report
async function pick(page, sels, ms) { // wait for any of the selectors, then use the most specific one that exists
  await page.locator(sels.join(',')).first().waitFor({ state: 'attached', timeout: ms });
  for (const sel of sels) if (await page.locator(sel).count()) return page.locator(sel).first();
  throw new Error('nothing matched');
}
async function diag(page, tag) { // what did the browser actually see? kept as short text + a picture saved for you
  const d = { url: page.url(), title: '', text: '' };
  try { d.title = (await page.title()).slice(0, 80); d.text = (await page.evaluate(() => document.body ? document.body.innerText : '')).replace(/\s+/g, ' ').trim().slice(0, 200); } catch {}
  try { fs.mkdirSync(DEBUG_DIR, { recursive: true }); await page.screenshot({ path: DEBUG_DIR + '/' + tag + '.png', timeout: 8000 }); fs.writeFileSync(DEBUG_DIR + '/' + tag + '.txt', d.url + '\n' + d.title + '\n\n' + (await page.content().catch(() => '')).slice(0, 150000)); } catch {}
  return d;
}
async function snapEl(page, el) { // element screenshot (JPEG); if the browser stalls on it, cut the same area out of a full-page picture
  const bb = await el.boundingBox().catch(() => null);
  const tall = bb && bb.height > MAX_SHOT_H;
  try {
    if (!tall) return await el.screenshot({ ...SHOT, timeout: 20000 });
    throw new Error('tall');
  } catch (e) {
    if (!bb) throw e;
    const sy = await page.evaluate(() => window.scrollY), sx = await page.evaluate(() => window.scrollX);
    return await page.screenshot({ ...SHOT, fullPage: true, clip: { x: bb.x + sx, y: bb.y + sy, width: Math.min(bb.width, 1400), height: Math.min(bb.height, MAX_SHOT_H) }, timeout: 40000 });
  }
}
// A page is loaded as a logged-out visitor. Errors carry .net (proxy/network) or .notFound (the exact comment is not on
// the page: NOT proof of anything) so the caller can retry or fall back to a typed-up copy.
async function openPage(page, url, tag) {
  const go = async () => { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); };
  try { await go(); } catch (e) {
    if (RULES.isProxyError(e.message)) { const x = new Error('proxy: ' + String(e.message).split('\n')[0]); x.net = 1; x.proxy = 1; throw x; }
    log('page was slow, trying once more'); await go();
  }
  await page.waitForTimeout(1500);
  const snap = await page.evaluate(() => (document.title + ' ' + (document.body ? document.body.innerText.slice(0, 400) : ''))).catch(() => '');
  if (BLOCKED.test(snap) && !/shreddit-comment|shreddit-post|thing comment|thing link/.test(await page.content().catch(() => ''))) {
    const d = await diag(page, tag); const e = new Error('Reddit blocked the browser (' + (d.title || d.text).slice(0, 90) + ')'); e.diag = d; e.blocked = 1; throw e;
  }
}
// reads one post or comment on the opened page: its OWN text (not its author line, not the replies under it)
const readEl = (el, kind) => el.evaluate((e, kind) => {
  const a = (k) => e.getAttribute && e.getAttribute(k), com = kind === 'comment';
  const root = com ? (e.closest('shreddit-comment, .thing') || e) : e;
  const own = (x) => !com || x.closest('shreddit-comment, .thing') === root;
  const b = [...e.querySelectorAll(com ? '[slot="comment"], .usertext-body, [id$="-comment-rtjson-content"]' : '[slot="text-body"], .usertext-body, [id$="-post-rtjson-content"]')].find(own);
  const flag = com ? (a('is-comment-deleted') != null || a('deleted') != null || a('is-removed') != null) : (a('is-removed') != null || a('removed') != null);
  return { found: true, kind, hasBody: !!b, body: b ? (b.innerText || b.textContent || '').slice(0, 3000) : '', media: !!(b && b.querySelector('img, video, gif-player, shreddit-player, faceplate-img')), flag, author: a('author') || '', text: (e.innerText || '').slice(0, 6000), score: a('score') };
}, kind).catch(() => ({ found: false }));
async function shoot(page, pair, words, layout, tag) {
  const L = LAYOUTS[layout], cid = commentId(pair.comment);
  if (!cid) throw new Error('no comment id in the link');
  await openPage(page, toBase(pair.comment, L.base()) + (layout === 'classic' ? '?context=0' : ''), tag);
  if (layout === 'classic') await page.locator('button[value="yes"], input[value="yes"]').first().click({ timeout: 1500 }).catch(() => {}); // 18+ gate
  let comEl, postEl;
  try { comEl = await pick(page, L.comment(cid), 30000); }
  catch (e) { const d = await diag(page, tag); const x = new Error('our comment was not found on the page; page says: "' + (d.title + ' | ' + d.text).slice(0, 140) + '"'); x.notFound = 1; x.diag = d; throw x; }
  try { postEl = await pick(page, L.post, 15000); } catch { postEl = null; }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await prep(page);
  await page.waitForTimeout(600);
  await markKeep([comEl, postEl]);
  await clearOverlays(page);
  // what the exact comment shows to a logged-out visitor
  const state = await readEl(comEl, 'comment');
  if (RULES.pageSeen(state) === 'removed') return { pageState: 'removed', comText: state.text || '' };
  if (postEl && RULES.pageSeen(await readEl(postEl, 'post')) === 'removed') return { pageState: 'removed', what: 'post', comText: state.text || '' }; // the comment is there, but its post is deleted: counts as deleted
  const nP = postEl ? await page.evaluate(([e, w, f]) => (new Function('return ' + f))()(e, w), [await postEl.evaluateHandle((e) => e), words, highlightFn.toString()]) : 0;
  const nC = await page.evaluate(([e, w, f]) => (new Function('return ' + f))()(e, w), [await comEl.evaluateHandle((e) => e), words, highlightFn.toString()]);
  await page.waitForTimeout(250);
  const postText = postEl ? await postEl.innerText().catch(() => '') : '', comText = await comEl.innerText().catch(() => '');
  await page.evaluate(() => (document.fonts && document.fonts.ready) || null).catch(() => {});
  await clearOverlays(page);
  const post = postEl ? await snapEl(page, postEl) : null;
  const com = await snapEl(page, comEl);
  const sc = state.score != null && /^-?\d+$/.test(String(state.score)) ? +state.score : null;
  return { pageState: RULES.pageSeen(state), post, com, postText, comText, hits: { post: nP, comment: nC }, score: sc };
}
// a post on its own: a real screenshot of the post
async function shootPost(page, url, words, tag) {
  await openPage(page, toBase(url, BASE), tag);
  let el;
  try { el = await pick(page, LAYOUTS.modern.post, 30000); }
  catch (e) { const d = await diag(page, tag); const x = new Error('the post was not found on the page; page says: "' + (d.title + ' | ' + d.text).slice(0, 140) + '"'); x.notFound = 1; throw x; }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await prep(page);
  await page.waitForTimeout(600);
  await markKeep([el]);
  await clearOverlays(page);
  const info = await readEl(el, 'post'), seen = RULES.pageSeen(info);
  if (seen === 'removed') return { pageState: 'removed' };
  const nP = await page.evaluate(([e, w, f]) => (new Function('return ' + f))()(e, w), [await el.evaluateHandle((e) => e), words, highlightFn.toString()]);
  const postText = await el.innerText().catch(() => '');
  const ps = await el.getAttribute('score').catch(() => null);
  await clearOverlays(page);
  return { pageState: seen, post: await snapEl(page, el), postText, hits: { post: nP, comment: 0 }, score: ps != null && /^-?\d+$/.test(ps) ? +ps : null };
}

/* ---------------- typed-up copy: used only when a screenshot is not possible ---------------- */
async function apiCard(postUrl, commentUrl, pid) { // asks the website's reddit-api function (it holds the Reddit API key; this worker never sees it)
  if (process.env.TYPED_COPY === '0') return null;
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 130000); // a deep read of a big thread can take a while
  try {
    const r = await fetch(SB + '/functions/v1/reddit-api', { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: 'Bearer ' + SERVICE }, // the website's functions read the key from here (new sb_secret_ keys too)
      body: JSON.stringify({ op: 'card', url: postUrl, comment: commentUrl || '', pid: pid || '' }) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    if (!r.ok && !j) { log('typed copy: function answered', r.status, t.slice(0, 120)); return null; }
    if (!j || j.ok === false) { log('typed copy not possible:', (j && (j.message || j.code)) || r.status); return null; }
    // the comments reply often leaves out the post's text: ask for the post in full (the function's 'read' request)
    if (j.post && !j.post.selftext) {
      try {
        const r2 = await fetch(SB + '/functions/v1/reddit-api', { method: 'POST', signal: ac.signal,
          headers: { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: 'Bearer ' + SERVICE },
          body: JSON.stringify({ op: 'read', url: postUrl, pages: 1 }) });
        const full = await r2.json();
        if (full && full.ok && full.post && full.post.selftext) j.post = { ...j.post, selftext: full.post.selftext };
      } catch (e) { log('typed copy: the full post was not available:', String(e.message).slice(0, 100)); }
    }
    return j;
  } catch (e) { log('typed copy not possible:', String(e.message).slice(0, 100)); return null; }
  finally { clearTimeout(tm); }
}
const fmtDate = (sec) => { try { return sec ? new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; } catch { return ''; } };
function hlText(t, words) {
  const e = esc(t); const w = (words || []).filter(Boolean);
  if (!w.length) return { html: e, n: 0 };
  const rx = new RegExp('(' + w.map((x) => esc(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi'); let n = 0;
  return { html: e.replace(rx, (m) => { n++; return '<mark>' + m + '</mark>'; }), n };
}
// a very long post is cut so the page stays readable; the post link is in the report
const excerpt = (t) => { t = String(t || ''); return t.length <= 2200 ? t : t.slice(0, 2200).replace(/\s+\S*$/, '') + ' ... [Excerpt. Read the full post at the post link.]'; };
const CARD_CSS = `*{box-sizing:border-box}body{margin:0;background:#fff;font-family:"Segoe UI",Helvetica,Arial,"Liberation Sans",sans-serif;color:#1e2a25}
 #c{width:900px;padding:22px 26px 20px;background:#faf8f4;border:1px solid #e6e2d9;border-left:8px solid #c26a1b;border-radius:14px}
 #c.cm{border-left-color:#2f5d4a;background:#f6f4ef}.tag{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.6px;color:#c26a1b;background:#fbebda;border-radius:999px;padding:3px 10px;margin-bottom:10px}
 .meta{font-size:13px;color:#6b7068;margin-bottom:8px}h1{font-size:23px;line-height:1.25;margin:0 0 10px;color:#14201a}.body{font-size:16px;line-height:1.55;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}
 .stats{margin-top:14px;font-size:15px;font-weight:700;color:#c26a1b}mark{background:#ffe94d;color:#000;font-weight:700;padding:0 1px;border-radius:2px}.note{margin-top:10px;font-size:11.5px;color:#8a8f86}
 .pics{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 4px}.pics img{display:block;max-width:100%;max-height:360px;border-radius:8px;border:1px solid #e6e2d9}.pics img:only-child{max-height:480px}`;
async function renderCard(ctx, html) {
  const pg = await ctx.newPage();
  try { await pg.setViewportSize({ width: 960, height: 800 }).catch(() => {}); await pg.setContent('<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>' + CARD_CSS + '</style></head><body>' + html + '</body></html>', { waitUntil: 'domcontentloaded' });
    // wait for the pictures (at most 10 seconds); a picture that does not load is left out
    await pg.evaluate(() => Promise.race([Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = r; i.onerror = () => { i.remove(); r(); }; }))), new Promise((r) => setTimeout(r, 10000))])).catch(() => {});
    await pg.evaluate(() => [...document.images].forEach((i) => { if (!i.complete || !i.naturalWidth) i.remove(); })).catch(() => {});
    return await (await pg.$('#c')).screenshot({ type: 'jpeg', quality: 82, timeout: 20000 }); }
  finally { await pg.close().catch(() => {}); }
}
async function typedShot(ctx, pair, words, pid) { // returns the same shape as shoot(): { post, com, postText, comText, hits }, or null
  const card = await apiCard(pair.post, pair.comment, pid); if (!card) return null;
  if (card.gone && !card.target) return { gone: true };
  const p = card.post || {}, c = card.target;
  if (!c) { log('typed copy: the comment was not found in the first pages of comments'); return null; }
  if (!p.title && !p.selftext) { log('typed copy: the post text was not available'); return null; }
  const when = fmtDate(Math.floor(Date.now() / 1000));
  const pt = hlText(excerpt(p.selftext), words), pti = hlText(p.title || '', words), ct = hlText(c.body || '', words);
  const stat = (a) => a.filter(Boolean).join('  ·  ');
  const postHtml = '<div id="c"><div class="tag">TYPED-UP COPY OF THE POST</div><div class="meta">' + esc(stat(['r/' + (p.subreddit || subOf(pair.post)), p.author ? 'Posted by u/' + p.author : '', fmtDate(p.created_utc)])) + '</div><h1>' + pti.html + '</h1>' + (pt.html ? '<div class="body">' + pt.html + '</div>' : '') + picsHtml(p.images) +
    '<div class="stats">' + esc(stat([p.score != null && p.score !== '' ? '▲ ' + Number(p.score).toLocaleString('en-US') + ' upvotes' : '', p.num_comments ? Number(p.num_comments).toLocaleString('en-US') + ' comments' : ''])) + '</div><div class="note">Copied from Reddit data on ' + esc(when) + '. Not a screenshot.</div></div>';
  const comHtml = '<div id="c" class="cm"><div class="tag" style="color:#2f5d4a;background:#e3efe9">TYPED-UP COPY OF THE COMMENT</div><div class="meta">' + esc(stat([c.author ? 'u/' + c.author : '', c.top === false ? 'a reply' : '', fmtDate(c.created_utc)])) + '</div><div class="body">' + ct.html + '</div>' +
    '<div class="stats" style="color:#2f5d4a">' + esc(c.score != null ? '▲ ' + c.score + ' point' + (Number(c.score) === 1 ? '' : 's') : '') + '</div><div class="note">Copied from Reddit data on ' + esc(when) + '. Not a screenshot.</div></div>';
  const post = await renderCard(ctx, postHtml), com = await renderCard(ctx, comHtml);
  return { post, com, postText: (p.title || '') + ' ' + (p.selftext || ''), comText: c.body || '', hits: { post: pt.n + pti.n, comment: ct.n }, typed: true, created: c.created_utc || p.created_utc || 0, score: c.score, apiState: RULES.textGone(c.body) ? 'removed' : 'live' };
}

async function typedPostOnly(ctx, postUrl, words) {
  const card = await apiCard(postUrl, ''); if (!card) return null;
  const p = card.post || {}; if (!p.title && !p.selftext) return null;
  const when = fmtDate(Math.floor(Date.now() / 1000)), stat = (a) => a.filter(Boolean).join('  ·  ');
  const pt = hlText(excerpt(p.selftext), words), pti = hlText(p.title || '', words);
  const html = '<div id="c"><div class="tag">TYPED-UP COPY OF THE POST</div><div class="meta">' + esc(stat(['r/' + (p.subreddit || subOf(postUrl)), p.author ? 'Posted by u/' + p.author : '', fmtDate(p.created_utc)])) + '</div><h1>' + pti.html + '</h1>' + (pt.html ? '<div class="body">' + pt.html + '</div>' : '') + picsHtml(p.images) +
    '<div class="stats">' + esc(stat([p.score != null && p.score !== '' ? '▲ ' + Number(p.score).toLocaleString('en-US') + ' upvotes' : '', p.num_comments ? Number(p.num_comments).toLocaleString('en-US') + ' comments' : ''])) + '</div><div class="note">Copied from Reddit data on ' + esc(when) + '. Not a screenshot.</div></div>';
  const removed = !!(p.removed_by_category || p.removed) || RULES.textGone(p.selftext);
  return { post: await renderCard(ctx, html), postText: (p.title || '') + ' ' + (p.selftext || ''), hits: { post: pt.n + pti.n, comment: 0 }, typed: true, created: p.created_utc || 0, removed, score: p.score };
}
const dayTxt = PDF.dayTxt;
/* ---------------- Find posts: searches Reddit for live posts that fit a brand, ranks them by keywords (no AI) ---------------- */
const patchFind = (id, o) => sb('/rest/v1/find_jobs?id=eq.' + id, { method: 'PATCH', body: o, headers: { Prefer: 'return=minimal' } });
const reEsc = (t) => t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
const termRx = (t) => new RegExp('(?<![a-z0-9])' + reEsc(t) + '(?![a-z0-9])', 'i');
const ASKING = /\b(recommend\w*|suggest\w*|looking for|looking to|searching for|where (?:can|do|should|to) (?:i|we)|which (?:one|is|are|should)|best|advice|help|need(?:ed)?|anyone (?:know|tried|used|have|recommend)|has anyone|does anyone|worth it|alternatives?|how (?:do|to|can|should) (?:i|we)|any tips|thoughts|experiences?|reviews?)\b/i;
const NEG_TITLE = /\b(hiring|for hire|we are hiring|sponsored|giveaway|promo code|discount code)\b/i;
function scorePost(p, o) { // o: {topics, brand, exclude, subs, now}
  const title = String(p.title || ''), body = String(p.selftext || '');
  const why = []; let topical = 0, matched = 0, inTitle = 0;
  for (const t of o.topics) {
    const rx = termRx(t), words = t.split(/\s+/).filter((w) => w.length > 2);
    if (rx.test(title)) { topical += inTitle === 0 ? 30 : 10; inTitle++; matched++; why.push('title has "' + t + '"'); }
    else if (words.length > 1 && words.every((w) => termRx(w).test(title))) { topical += inTitle === 0 ? 26 : 9; inTitle++; matched++; why.push('title has the words of "' + t + '"'); }
    else if (rx.test(body)) { topical += matched === 0 ? 12 : 5; matched++; why.push('post text has "' + t + '"'); }
    else if (words.length > 1 && words.every((w) => termRx(w).test(body))) { topical += 8; matched++; why.push('post text has the words of "' + t + '"'); }
  }
  if (!matched) return { score: 0, why: [], brandMentioned: false };
  let s = Math.min(65, topical);
  if (ASKING.test(title)) { s += 14; why.push('asks for help or a recommendation'); } else if (ASKING.test(body.slice(0, 500))) { s += 6; why.push('looks like a question or request'); }
  if (/\?/.test(title)) s += 5;
  const n = +p.num_comments || 0; s += Math.min(8, Math.round(Math.log2(n + 1) * 1.6)); if (n > 200) s -= 5;
  const age = (o.now - p.created_utc) / 86400; if (age <= 2) s += 6; else if (age <= 7) s += 4; else if (age <= 30) s += 2;
  if (o.subs.length && o.subs.some((x) => x.toLowerCase() === String(p.subreddit || '').toLowerCase())) { s += 6; why.push('in a community you chose'); }
  const text = title + ' ' + body;
  const ex = o.exclude.find((t) => termRx(t).test(text)); if (ex) { s -= 40; why.push('mentions "' + ex + '" (word to avoid)'); }
  if (NEG_TITLE.test(title)) s -= 25;
  const brandMentioned = o.brand.some((t) => termRx(t).test(text));
  if (n) why.push(n + ' comment' + (n === 1 ? '' : 's')); else why.push('no comments yet');
  return { score: Math.max(0, Math.min(100, Math.round(s))), why, brandMentioned };
}
async function redditListing(path) { // one search page, with patience when Reddit says slow down
  for (let a = 0; ; a++) {
    const r = await curl(BASE + path);
    if (r.status === 429 || (r.status === 403 && /blocked|too many|rate/i.test(r.body))) {
      if (a < 2) { if (!(await rotate())) await sleep((+process.env.SLOW_WAIT_MS || 20000) * (a + 1)); continue; }
      const e = new Error('HTTP ' + r.status); e.slow = 1; throw e;
    }
    let j = null; try { j = JSON.parse(r.body); } catch {}
    if (!j || !j.data) throw new Error('HTTP ' + r.status + (j ? ' unexpected answer' : ' got a web page instead of search results'));
    return j.data;
  }
}
async function runFind(job) {
  const k = job.keywords || {}, list = (a) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter(Boolean);
  // the subreddit filter chosen on the website: only these (searched inside them), also these (extra searches), never these
  const sf = k.sf && Array.isArray(k.sf.subs) && k.sf.subs.length ? { mode: k.sf.mode, subs: k.sf.subs.map((x) => String(x).toLowerCase()).filter((x) => /^\w+$/.test(x)) } : null;
  const topics = list(k.topics).slice(0, 15), exclude = list(k.exclude), subs = (sf && sf.mode === 'only' ? sf.subs : list(k.subs).map((x) => x.replace(/^\/?r\//i, ''))).filter((x) => /^\w+$/.test(x)), brand = list(k.brand);
  const sfOk = (sub) => { if (!sf) return true; const s = String(sub || '').toLowerCase(); return sf.mode === 'never' ? !sf.subs.includes(s) : sf.mode === 'only' ? sf.subs.includes(s) : true; };
  const want = Math.max(1, Math.min(200, +job.want || 20));
  const now = Math.floor(Date.now() / 1000);
  const fromTs = Date.parse((job.date_from || '1970-01-01') + 'T00:00:00Z') / 1000, toTs = Date.parse((job.date_to || '2999-01-01') + 'T23:59:59Z') / 1000;
  const ageDays = (now - fromTs) / 86400, T = ageDays <= 1.5 ? 'day' : ageDays <= 8 ? 'week' : ageDays <= 32 ? 'month' : ageDays <= 370 ? 'year' : 'all';
  const windowDays = Math.max(1, (Math.min(toTs, now) - fromTs) / 86400);
  const found = new Map(); let reqs = 0, ok = 0, failed = 0, lastErr = '';
  const bump = (n) => patchFind(job.id, { progress: n }).catch(() => {});
  if (!topics.length) { await patchFind(job.id, { status: 'failed', retry_local: false, note: 'There are no keywords to search for.', finished_at: new Date().toISOString() }); return; }
  const ipt = process.env.SHOW_IP === '1' ? await curl('https://api.ipify.org', { json: false }).catch(() => null) : null; if (ipt) log('exit IP seen by the internet:', ipt.body.trim(), PROXY ? '(through proxy)' : '(NO proxy set)');
  const base = subs.length ? '/r/' + subs.join('+') + '/search.json?restrict_sr=1&' : '/search.json?';
  for (let ti = 0; ti < topics.length; ti++) {
    const t = topics[ti], q = encodeURIComponent(/\s/.test(t) ? '"' + t + '"' : t);
    const plans = [{ sort: 'relevance', pages: 1 }, ...(windowDays <= 31 ? [{ sort: 'new', pages: 2 }] : [])];
    log((ti + 1) + '/' + topics.length, 'searching', t);
    for (const pl of plans) {
      let after = '';
      for (let pg = 0; pg < pl.pages; pg++) {
        if (reqs >= (+process.env.MAX_REQS || 90)) break;
        reqs++;
        try {
          const d = await redditListing(base + 'q=' + q + '&sort=' + pl.sort + '&t=' + T + '&type=link&limit=100&raw_json=1' + (after ? '&after=' + after : ''));
          ok++;
          const kids = d.children || [];
          for (const c of kids) if (c.kind === 't3' && c.data && !found.has(c.data.id)) found.set(c.data.id, c.data);
          const oldest = kids.length ? Math.min(...kids.map((c) => c.data.created_utc || now)) : 0;
          after = d.after || ''; if (!after || !kids.length || (pl.sort === 'new' && oldest < fromTs)) break;
        } catch (e) { failed++; lastErr = String(e.message || e).slice(0, 120); log('search problem:', lastErr); if (e.net) throw e; break; }
        await sleep(GAP_MS);
      }
    }
    bump(ti + 1);
  }
  if (sf && sf.mode === 'also') { // also search inside these subreddits
    const ab = '/r/' + sf.subs.slice(0, 10).join('+') + '/search.json?restrict_sr=1&';
    for (const t of topics) {
      if (reqs >= (+process.env.MAX_REQS || 90) + 15) break; reqs++;
      try { const d = await redditListing(ab + 'q=' + encodeURIComponent(/\s/.test(t) ? '"' + t + '"' : t) + '&sort=relevance&t=' + T + '&type=link&limit=100&raw_json=1'); ok++; for (const c of d.children || []) if (c.kind === 't3' && c.data && !found.has(c.data.id)) found.set(c.data.id, c.data); }
      catch (e) { failed++; lastErr = String(e.message || e).slice(0, 120); if (e.net) throw e; }
      await sleep(GAP_MS);
    }
  }
  log('collected', found.size, 'posts from', ok, 'searches,', failed, 'problems');
  let nSf = 0;
  const bad = [], res = [];
  for (const p of found.values()) {
    if (p.created_utc < fromTs || p.created_utc > toTs) continue;
    if (!sfOk(p.subreddit)) { nSf++; continue; }
    const gone = p.removed_by_category || RULES.textGone(p.selftext) || p.author === '[deleted]' || p.locked || p.archived || p.over_18 || p.quarantine;
    if (gone) { bad.push(p.id); continue; }
    const sc = scorePost(p, { topics, brand, exclude, subs, now });
    if (sc.score < (+process.env.MIN_SCORE || 25)) continue;
    res.push({ title: String(p.title || '').slice(0, 220), url: 'https://www.reddit.com' + p.permalink, sub: p.subreddit, created: new Date(p.created_utc * 1000).toISOString(), comments: p.num_comments || 0, upvotes: p.score || 0, relevance: sc.score, why: sc.why.slice(0, 4), brand_mentioned: sc.brandMentioned, snippet: String(p.selftext || '').replace(/\s+/g, ' ').trim().slice(0, 220), body: String(p.selftext || '').replace(/\r/g, '').trim().slice(0, 1500), author: p.author || '', images: rdImgs(p) });
  }
  res.sort((a, b) => b.relevance - a.relevance || new Date(b.created) - new Date(a.created));
  const top = res.slice(0, want);
  if (!ok) { // nothing could be searched at all
    const esc2 = !LOCAL && process.env.ESCALATE !== '0';
    await patchFind(job.id, { status: 'failed', retry_local: esc2, note: 'Reddit would not answer the search (' + lastErr + ').' + (esc2 ? ' Your computer will try next. It needs the Keep_running window open.' : ' Try again in a few minutes.'), finished_at: new Date().toISOString() });
    return;
  }
  const note = top.length ? (top.length < want ? 'Found ' + top.length + ' fitting posts in this period (you asked for ' + want + '). Try wider dates or more keywords for more.' : null) : 'No live posts fitted these keywords in this period. Try wider dates or more keywords.';
  const rules = {}; // community rules are not collected any more (slow, and Reddit blocks them)
  const doneRow = { status: 'done', retry_local: false, results: top, found: top.length, progress: topics.length, note: (note || '') + (nSf ? (note ? ' ' : '') + 'The subreddit filter hid ' + nSf + ' post' + (nSf === 1 ? '' : 's') + '.' : '') + (failed ? (note ? ' ' : '') + failed + ' search' + (failed === 1 ? '' : 'es') + ' could not be completed, so some posts may be missing.' : '') || null, finished_at: new Date().toISOString() };
  try { await patchFind(job.id, Object.keys(rules).length ? { ...doneRow, rules } : doneRow); }
  catch (e) { log('saving the community rules failed (is supabase_update_20.sql run?), saving the posts without them:', String(e.message || e).slice(0, 100)); await patchFind(job.id, doneRow); }
  log('find saved:', top.length, 'posts');
}
async function fetchRules(subs) { // the written rules of each community, so they can be added to the downloads
  const out = {}, seen = new Set(), list = [];
  for (const s of subs) { const k = String(s || '').toLowerCase(); if (k && /^\w+$/.test(k) && !seen.has(k)) { seen.add(k); list.push(String(s)); } }
  let n = 0;
  const L = list.slice(0, 30);
  const one = async (s) => {
    try {
      const r = await curl(BASE + '/r/' + s + '/about/rules.json?raw_json=1');
      let j = null; try { j = JSON.parse(r.body); } catch {}
      const arr = j && Array.isArray(j.rules) ? j.rules : [];
      if (arr.length) { out[s.toLowerCase()] = { rules: arr.slice(0, 20).map((x) => ({ n: String(x.short_name || '').slice(0, 120), d: String(x.description || '').replace(/\s+/g, ' ').trim().slice(0, 500) })) }; n++; }
    } catch (e) { log('rules for r/' + s + ' not available:', String(e.message || e).slice(0, 60)); }
  };
  for (let i = 0; i < L.length; i += 4) { await Promise.all(L.slice(i, i + 4).map(one)); await sleep(300); }
  log('community rules collected for', n, 'of', list.length, 'communities');
  return out;
}
async function claimFind() {
  const hdr = { Prefer: 'return=representation' };
  const rows = LOCAL
    ? await sb('/rest/v1/find_jobs?retry_local=eq.true&order=created_at.asc&limit=1').catch(() => [])
    : await (async () => {
      const stale = new Date(Date.now() - 45 * 60000).toISOString(), staleWeb = new Date(Date.now() - 4 * 60000).toISOString();
      await sb('/rest/v1/find_jobs?status=eq.running&started_at=lt.' + stale, { method: 'PATCH', body: { status: 'pending' }, headers: { Prefer: 'return=minimal' } }).catch(() => {});
      // a search that was running in the website's own browser and was left (page closed) is taken over after 4 minutes without a sign of life
      await sb('/rest/v1/find_jobs?status=eq.running&note=like.' + encodeURIComponent('Searching from your browser*') + '&started_at=lt.' + staleWeb, { method: 'PATCH', body: { status: 'pending', progress: 0, note: 'The search in your browser was interrupted, so the background worker took it over.' }, headers: { Prefer: 'return=minimal' } }).catch(() => {});
      return sb('/rest/v1/find_jobs?status=eq.pending&order=created_at.asc&limit=1').catch(() => []);
    })();
  if (!rows || !rows[0]) return null;
  const cond = LOCAL ? '&retry_local=eq.true' : '&status=eq.pending';
  const got = await sb('/rest/v1/find_jobs?id=eq.' + rows[0].id + cond, { method: 'PATCH', body: { status: 'running', retry_local: false, started_at: new Date().toISOString(), progress: 0, note: LOCAL ? 'Your computer is searching.' : null }, headers: hdr });
  return got && got[0] ? got[0] : null;
}


async function claim() {
  const hdr = { Prefer: 'return=representation' };
  const start = { status: 'running', started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString(), progress: 0, stage: 'starting', detail: 'Getting the browser ready' };
  const patchClaim = async (q, body) => { try { return await sb(q, { method: 'PATCH', body, headers: hdr }); } catch (e) { if (!/heartbeat_at|stage|detail/.test(String(e.message))) throw e; const { heartbeat_at, stage, detail, ...rest } = body; return sb(q, { method: 'PATCH', body: rest, headers: hdr }); } };
  if (LOCAL) {
    // Your computer: first the reports GitHub could not finish, then (only if you chose so) brand-new ones.
    let rows = await sb('/rest/v1/report_jobs?retry_local=eq.true&status=neq.paused&order=created_at.asc&limit=1').catch(() => []);
    if ((!rows || !rows[0]) && process.env.LOCAL_TAKE_NEW === '1') {
      rows = await sb('/rest/v1/report_jobs?status=eq.pending&order=created_at.asc&limit=1');
      if (!rows || !rows[0]) return null;
      const got = await patchClaim('/rest/v1/report_jobs?id=eq.' + rows[0].id + '&status=eq.pending', { ...start, note: 'Your computer is making this report.' });
      return got && got[0] ? got[0] : null;
    }
    if (!rows || !rows[0]) return null;
    const got = await patchClaim('/rest/v1/report_jobs?id=eq.' + rows[0].id + '&retry_local=eq.true', { ...start, retry_local: false, skipped: [], included: 0, note: 'Your computer is making this report.' });
    return got && got[0] ? got[0] : null;
  }
  // a report whose worker stopped answering is taken again (the database also does this every few minutes)
  const stale = new Date(Date.now() - 45 * 60000).toISOString();
  await sb('/rest/v1/report_jobs?status=eq.running&started_at=lt.' + stale + '&or=(heartbeat_at.is.null,heartbeat_at.lt.' + new Date(Date.now() - 15 * 60000).toISOString() + ')', { method: 'PATCH', body: { status: 'pending' }, headers: { Prefer: 'return=minimal' } }).catch(() => {});
  const f = ONLY ? '&id=eq.' + ONLY : '';
  const rows = await sb('/rest/v1/report_jobs?status=eq.pending' + f + '&order=created_at.asc&limit=1');
  if (!rows || !rows[0]) return null;
  const got = await patchClaim('/rest/v1/report_jobs?id=eq.' + rows[0].id + '&status=eq.pending', { ...start, note: null });
  return got && got[0] ? got[0] : null;
}

// The brand's client and the report's dates, for the cover page.
async function jobMeta(job) {
  const meta = { client: '', from: job.date_from || '', to: job.date_to || '' };
  try {
    const q = job.brand_id ? 'id=eq.' + job.brand_id : job.brand_name ? 'name=eq.' + encodeURIComponent(job.brand_name) : '';
    if (q) {
      const b = await sb('/rest/v1/brands?select=client_id&limit=1&' + q);
      const cid = b && b[0] && b[0].client_id;
      if (cid) { const c = await sb('/rest/v1/clients?select=name&id=eq.' + cid); meta.client = (c && c[0] && c[0].name) || ''; }
    }
  } catch (e) { log('client name not read:', String(e.message).slice(0, 80)); }
  return meta;
}
// The links' saved history, read fresh from the database when the report starts (the page may be old).
async function freshPieces(pairs) {
  const ids = [...new Set(pairs.flatMap((p) => [p.piece_id, p.post_piece_id]).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x || ''))))];
  const m = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    try { (await sb('/rest/v1/pieces?select=id,url,status,hist,published_at,score&id=in.(' + ids.slice(i, i + 80).join(',') + ')') || []).forEach((p) => m.set(p.id, p)); }
    catch (e) { log('fresh status not read:', String(e.message).slice(0, 80)); }
  }
  return m;
}
async function savePdf(job, html, name) {
  let pdf;
  const print = async (pg, cdpPrint) => {
    for (const [w, q] of [[1500, 0.8], [1100, 0.6], [900, 0.45]]) { // smaller pictures until it is small enough to email (15 MB)
      await pg.setContent(html, { waitUntil: 'load' });
      await PDF.shrinkImages(pg, w, q);
      pdf = await cdpPrint(pg);
      if (pdf.length < 15e6) break;
      log('PDF is ' + Math.round(pdf.length / 1e6) + ' MB, making the pictures smaller');
    }
  };
  if (!LOCAL) {
    let b; try { b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium' }); } catch { b = await chromium.launch(); }
    try { const pg = await (await b.newContext()).newPage(); await print(pg, (p) => p.pdf({ format: 'Letter', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } })); }
    finally { await b.close().catch(() => {}); }
  } else { // a visible browser cannot print to PDF, so a hidden one does it
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'viko-pdf-'));
    const pb = await openOwnBrowser({ exe: findPdfBrowser(), profile: tmp, headless: true });
    try {
      const pc = pb.browser.contexts()[0] || await pb.browser.newContext();
      const pg = await pc.newPage();
      const cdp = await pc.newCDPSession(pg);
      await print(pg, async () => Buffer.from((await cdp.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 })).data, 'base64'));
    } finally { await pb.browser.close().catch(() => {}); killTree(pb.child); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }
  const objPath = job.id + '/' + name + '.pdf';
  await sb('/storage/v1/object/reports/' + objPath, { method: 'POST', raw: true, body: pdf, headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'true' } });
  return { objPath, size: pdf.length };
}

async function runJob(job) {
  if (job.source === 'posts') { // old request from before: post pages are now made in the website itself
    await patchJob(job.id, { status: 'failed', retry_local: false, note: 'Post pages are now typed up inside the website (Reddit work > Find posts > Make post pages). This old request was closed.', finished_at: new Date().toISOString() });
    return;
  }
  const kws = String(job.keyword || '').split(',').map((s) => s.trim()).filter(Boolean);
  const pairs = Array.isArray(job.pairs) ? job.pairs : [];
  const total = pairs.length;
  const items = [], missing = [];
  let relay = null, browser = null, ctx = null, page = null, ownChild = null, noHit = 0, done = 0, fatal = null, stopAs = '';
  let shotFails = 0, proxyFails = 0, lastPartial = Date.now(), sincePartial = 0;
  const say = (stage, detail, extra = {}) => patchJob(job.id, { stage, detail: String(detail || '').slice(0, 220), progress: Math.min(done, total), ...extra }).catch(() => {});
  const meta = await jobMeta(job);
  const fresh = await freshPieces(pairs);
  // what the database already proves about a link (fresh), or what the page sent when it has no link id
  const savedOf = (raw, which = 'piece_id') => {
    const p = fresh.get(raw[which]);
    if (p) return RULES.truthOfPiece(p);
    if (which === 'piece_id' && raw.truth) return { s: raw.truth === 'checking' ? 'checking' : raw.truth, proven: !!raw.proven };
    return null;
  };
  const scoreOf = (raw) => { const p = fresh.get(raw.piece_id); return p && p.score != null ? p.score : raw.score ?? null; };

  async function openBrowser() {
    if (LOCAL) {
      const exe = findBrowser();
      if (!exe) throw new Error('Brave was not found on this computer. Put its path in settings.env as BROWSER_PATH=...');
      log('using your own browser:', exe);
      const own = await openOwnBrowser({ exe, profile: PROFILE, headless: process.env.HEADLESS === '1' });
      browser = own.browser; ownChild = own.child;
      ctx = browser.contexts()[0] || await browser.newContext();
    } else {
      const largs = ['--disable-blink-features=AutomationControlled', '--disable-background-networking'].concat(relay ? ['--proxy-server=socks5://127.0.0.1:' + relay.port] : []);
      try { browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium', args: largs }); } catch (e) { log('using the standard browser build'); browser = await chromium.launch({ args: largs }); }
      ctx = await browser.newContext({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1.4, locale: 'en-US', userAgent: UA_WEB });
      if (COOKIE) {
        const host = new URL(BASE).hostname.replace(/^www\./, '');
        await ctx.addCookies(COOKIE.split(';').map((c) => c.trim()).filter(Boolean).map((c) => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), domain: host, path: '/' }; })).catch(() => {});
      }
      await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    }
    page = await ctx.newPage();
    page.setDefaultNavigationTimeout(60000);
    if (LOCAL) { // sharp screenshots (like a high-resolution screen) without changing how the browser looks to Reddit
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1400, deviceScaleFactor: 1.4, mobile: false });
    }
  }
  async function closeBrowser() { if (browser) await browser.close().catch(() => {}); if (ownChild) killTree(ownChild); browser = null; ownChild = null; }
  // The proxy failed: get a new IP and try again. After 3 failures in a row, go on without the proxy (alert raised).
  async function proxyTrouble() {
    proxyFails++;
    if (proxyFails < 3 && await rotate()) { log('new proxy IP, trying again'); return true; }
    if (proxyFails >= 3 && relay && !LOCAL) {
      log('THE PROXY KEEPS FAILING, going on without it');
      alertSet('proxy', 'The proxy for reports keeps failing', 'Report "' + (job.title || '') + '" went on without the proxy after 3 failures in a row. Reddit may block more screenshots, so more items are typed up. Check the proxy is paid and on.');
      await closeBrowser(); try { relay.close(); } catch {} relay = null; PROXY = '';
      await openBrowser(); proxyFails = 0; return true;
    }
    await sleep(15000); return proxyFails < 3;
  }
  const savePartial = async () => {
    if (!items.length) return;
    try { await say('saving', 'Saving a part-way copy'); const r = await savePdf(job, PDF.reportHtml(job, items, missing, { ...meta, final: false, done, total }), 'partial'); await patchJob(job.id, { partial_path: r.objPath }); log('part-way copy saved'); }
    catch (e) { log('part-way copy not saved:', String(e.message).slice(0, 100)); }
    lastPartial = Date.now(); sincePartial = 0;
  };

  // one link -> { item } or { miss: { reason, retry } }
  async function doOne(raw, n, second) {
    const tag = n + '/' + total;
    const pair = { post: raw.post || '', comment: raw.comment || '', sub: raw.sub || '' };
    const want = raw.want === 'any' || raw.want === 'gone' ? raw.want : 'live';
    const isPost = raw.kind === 'post';
    const saved = savedOf(raw);
    const base = { post: raw.post || pair.post, comment: isPost ? '' : (raw.comment || pair.comment), sub: pair.sub || subOf(pair.comment || pair.post), date: raw.date || '', score: scoreOf(raw), kind: isPost ? 'post' : 'comment' };
    const miss = (reason, retry = false) => ({ miss: { post: base.post, comment: base.comment, date: base.date, reason, retry } });
    const goneItem = (what, why) => ({ item: { ...base, gone: true, what, goneWhy: why || '' } });
    if (isPost) { // a post the brand published (on its own, or with its comments)
      if (!pair.post) return miss('No post link');
      // 1) The page, as a logged-out visitor, first: THE answer, and the screenshot in one go (a short link is followed by the browser).
      let shot = null, page1 = 'unknown'; const errs = [];
      const tryPost = async (tagx) => { const s = await shootPost(page, pair.post, kws, tagx); page1 = s.pageState; return s; };
      if (!(shotFails >= 3 && n % 6 !== 0)) {
        try { shot = await tryPost(n + '_post'); if (shot.pageState !== 'removed') shotFails = 0; proxyFails = 0; }
        catch (e) { if (e.proxy && await proxyTrouble()) { try { shot = await tryPost(n + '_post2'); } catch (e2) { errs.push('screenshot: ' + String(e2.message).split('\n')[0].slice(0, 140)); } } else { if (e.blocked || e.notFound) shotFails++; errs.push('screenshot: ' + String(e.message).split('\n')[0].slice(0, 140)); } }
      }
      if (page1 === 'removed') { prove(pair.post, 'removed', 'logged-out view: shown as [removed] (the post)', raw.piece_id, null, 'page'); return want === 'live' ? miss('Post is no longer live (shown as removed to a logged-out visitor)') : goneItem('post'); }
      if (page1 === 'live' && shot && shot.post) {
        if (want === 'gone') return miss('The post is live, so it is not in a deleted-only report');
        if (shot.score != null) base.score = shot.score;
        prove(pair.post, 'live', '', raw.piece_id, base.score, 'page');
        log(tag, 'post screenshotted');
        return { item: { ...base, post: raw.post || pair.post, typed: false, hits: shot.hits, postImg: shot.post.toString('base64'), comImg: '', created: 0 } };
      }
      // 2) The page could not be read: Reddit's data feed (one request), then a typed-up copy.
      const v = await apiLive([{ url: pair.post, kind: 'post' }]).catch(() => null);
      if (v && v[0] && v[0].resolved) pair.post = v[0].resolved;
      let api = v && v[0] && v[0].s !== 'unknown' ? v[0].s : 'unknown', apiWhy = v && v[0] ? v[0].why : '';
      if (api === 'unknown' && !LOCAL) { try { const l = await lookSoft(pair.post, 'post'); if (!l.unknown) { api = l.live ? 'live' : 'removed'; apiWhy = l.why; } } catch {} }
      if (v && v[0] && v[0].score != null) base.score = v[0].score;
      if (api === 'removed') {
        prove(pair.post, 'removed', apiWhy || 'shown as [removed] (the post)', raw.piece_id, null, /logged-out/.test(apiWhy || '') ? 'page' : 'api');
        return want === 'live' ? miss('Post is no longer live (deleted or removed on Reddit)') : goneItem('post', apiWhy);
      }
      if (want === 'gone' && RULES.decide({ api, saved }) === 'live') return miss('The post is live, so it is not in a deleted-only report');
      shot = null;
      try { const t = await typedPostOnly(ctx, pair.post, kws); if (t && t.removed) { prove(pair.post, 'removed', 'shown as [removed] in Reddit\'s data', raw.piece_id, null, 'api'); return want === 'live' ? miss('Post is no longer live (shown as [removed] in Reddit\'s data)') : goneItem('post'); } shot = t; if (t && t.score != null) base.score = t.score; }
      catch (e) { errs.push('typed copy: ' + String(e.message).split('\n')[0].slice(0, 100)); }
      const fin = RULES.decide({ page: page1, api: api !== 'unknown' ? api : shot ? 'live' : 'unknown', saved });
      if (want === 'gone') return fin === 'removed' ? goneItem('post') : miss(fin === 'live' ? 'The post is live, so it is not in a deleted-only report' : 'Needs manual check: not proven deleted to a logged-out visitor, so it is not called deleted', fin !== 'live');
      if (!shot) return miss(fin === 'unsure' ? 'Needs manual check: Reddit would not show it to a logged-out visitor (' + errs.join('; ').slice(0, 200) + ')' : 'Needs manual check: could not capture the post (' + errs.join('; ').slice(0, 200) + ')', true);
      if (api === 'live' || shot.typed) prove(pair.post, 'live', '', raw.piece_id, base.score, 'api'); // seen live in Reddit's data (and its upvotes)
      log(tag, 'post typed up');
      return { item: { ...base, post: raw.post || pair.post, typed: true, hits: shot.hits, postImg: shot.post.toString('base64'), comImg: '', created: shot.created || 0 } };
    }
    // ---- a comment ----
    if (pair.comment && RULES.isShare(pair.comment)) { // short comment link: find the real one
      const viaApi = await apiLive([{ url: pair.comment, kind: 'comment', post: raw.post || pair.post }]).catch(() => null);
      if (viaApi && viaApi[0] && viaApi[0].resolved && commentId(viaApi[0].resolved)) { log(tag, 'share link opened by the Reddit API helper'); pair.comment = viaApi[0].resolved; }
      else try { pair.comment = LOCAL ? await resolveShortInBrowser(page, pair.comment, true) : await resolveShort(pair.comment, true); await sleep(GAP_MS); } catch (e) { return miss('Short comment link could not be opened (' + String(e.message).slice(0, 80) + ')', true); }
    }
    if (!pair.comment || !ids(pair.comment) || !commentId(pair.comment)) return miss('Link is not a Reddit comment link');
    // the post is always the one in the comment's own link (a task's post can be a different thread)
    pair.post = RULES.postUrlOf(pair.comment) || pair.post;
    base.post = raw.post && RULES.postIdOf(raw.post) === RULES.postIdOf(pair.comment) ? raw.post : pair.post;
    log(tag, 'opening', pair.comment.replace(/^https?:\/\/[^/]+/, '').slice(0, 70));
    // 1) The page, as a logged-out visitor, first: it is THE answer (what clients see) and gives the screenshot in one go.
    //    Reddit's data feed (slower) is only asked when the page cannot be read.
    let shot = null, pageState = 'unknown', pageWhat = ''; const errs = [];
    const typedFirst = process.env.TYPED_FIRST === '1' || (shotFails >= 3 && n % 6 !== 0);
    const tryShot = async () => {
      try { const s = await shoot(page, pair, kws, 'modern', n + '_modern' + (second ? '_2' : '')); pageState = s.pageState; pageWhat = s.what || pageWhat; if (s.pageState === 'removed') return null; shotFails = 0; proxyFails = 0; return s; }
      catch (e) {
        if (e.proxy && await proxyTrouble()) { try { const s = await shoot(page, pair, kws, 'modern', n + '_retry'); pageState = s.pageState; pageWhat = s.what || pageWhat; return s.pageState === 'removed' ? null : s; } catch (e2) { errs.push('screenshot: ' + String(e2.message).split('\n')[0].slice(0, 140)); return null; } }
        if (e.blocked || e.notFound) shotFails++;
        errs.push('screenshot: ' + String(e.message).split('\n')[0].slice(0, 160)); log(tag, 'screenshot failed:', String(e.message).split('\n')[0]); return null;
      }
    };
    let typedState = 'unknown';
    const tryTyped = async () => {
      try { const t = await typedShot(ctx, pair, kws, raw.piece_id); if (!t) { errs.push('typed copy: not available'); return null; } if (t.gone) { typedState = 'removed'; return null; } typedState = t.apiState; if (t.apiState === 'removed') return null; return t; }
      catch (e) { errs.push('typed copy: ' + String(e.message).split('\n')[0].slice(0, 120)); return null; }
    };
    const itemOf = (s, sub) => ({ item: { ...base, comment: pair.comment, typed: !!s.typed, sub: pair.sub || sub || subOf(pair.comment), hits: s.hits, postImg: s.post ? s.post.toString('base64') : '', comImg: s.com.toString('base64'), created: s.created || 0 } });
    if (!typedFirst) shot = await tryShot();
    if (pageState === 'removed') {
      prove(pair.comment, 'removed', pageWhat === 'post' ? RULES.POST_GONE_WHY : 'logged-out view: shown as [removed] on the comment\'s own page', raw.piece_id, null, 'page');
      return want === 'live' ? miss(pageWhat === 'post' ? 'Its post was deleted on Reddit, so the comment counts as deleted' : 'Comment is no longer live (shown as removed to a logged-out visitor)') : goneItem(pageWhat === 'post' ? 'post' : 'comment');
    }
    if (pageState === 'live' && shot) {
      if (want === 'gone') return miss('The comment is live, so it is not in a deleted-only report');
      if (shot.score != null) base.score = shot.score;
      prove(pair.comment, 'live', '', raw.piece_id, base.score, 'page');
      if (kws.length && !shot.hits.comment) noHit++;
      log(tag, 'captured (highlights: post ' + shot.hits.post + ', comment ' + shot.hits.comment + ')');
      return itemOf(shot, '');
    }
    // 2) The page could not be read: Reddit's data feed decides, and a typed-up copy replaces the screenshot.
    const { lc, lp } = await liveCheck(pair);
    const apiC = lc.unknown ? 'unknown' : lc.live ? 'live' : 'removed', apiP = lp.unknown ? 'unknown' : lp.live ? 'live' : 'removed';
    if (lc.score != null) base.score = lc.score;
    const postSaved = raw.post_piece_id ? savedOf(raw, 'post_piece_id') : null;
    const postGone = apiP === 'removed' || (apiP === 'unknown' && postSaved && postSaved.proven && postSaved.s === 'removed');
    if (apiC === 'removed' || postGone) {
      if (apiC === 'removed') prove(pair.comment, 'removed', lc.why, raw.piece_id, null, /logged-out/.test(lc.why || '') ? 'page' : 'api');
      if (apiP === 'removed' && raw.post_piece_id) prove(pair.post, 'removed', lp.why, raw.post_piece_id, null, /logged-out/.test(lp.why || '') ? 'page' : 'api');
      const what = apiC === 'removed' && postGone && !/irrelevant as post/.test(lc.why || '') ? 'both' : postGone ? 'post' : 'comment';
      return want === 'live' ? miss(what === 'post' ? 'Its post was deleted on Reddit, so the comment counts as deleted' : 'Comment is no longer live (deleted or removed on Reddit)') : goneItem(what, apiC === 'removed' ? lc.why : lp.why);
    }
    if (want === 'gone' && RULES.decide({ api: apiC, saved }) === 'live') return miss('The comment is live, so it is not in a deleted-only report');
    if (!shot) shot = await tryTyped();
    if (!shot && typedFirst && typedState !== 'removed') { shot = await tryShot(); if (pageState === 'removed') { prove(pair.comment, 'removed', 'logged-out view: shown as [removed] on the comment\'s own page', raw.piece_id, null, 'page'); return want === 'live' ? miss('Comment is no longer live (shown as removed to a logged-out visitor)') : goneItem('comment'); } }
    if (shot && !shot.typed) log(tag, 'screenshot taken after the data check'); else if (shot) log(tag, 'screenshot not possible, typed-up copy used');
    const fin = RULES.decide({ page: pageState, api: apiC !== 'unknown' ? apiC : typedState, saved });
    if (fin === 'removed') {
      if (typedState === 'removed') prove(pair.comment, 'removed', 'api: shown as [removed] in Reddit\'s data', raw.piece_id, null, 'api');
      return want === 'live' ? miss('Comment is no longer live (deleted or removed on Reddit)') : goneItem('comment');
    }
    if (want === 'gone') return miss(fin === 'live' ? 'The comment is live, so it is not in a deleted-only report' : 'Needs manual check: not proven deleted to a logged-out visitor, so it is not called deleted', fin !== 'live');
    if (!shot) return miss('Needs manual check: ' + (fin === 'unsure' ? 'not proven live or deleted to a logged-out visitor. ' : 'could not capture the page. ') + 'Each attempt: ' + errs.join(' || ').slice(0, 300), true);
    if (kws.length && !shot.hits.comment) noHit++;
    if (shot.score != null && base.score == null) base.score = shot.score;
    if (!shot.typed && pageState === 'live') prove(pair.comment, 'live', '', raw.piece_id, base.score, 'page');
    log(tag, 'captured' + (shot.typed ? ' (typed copy)' : '') + ' (highlights: post ' + shot.hits.post + ', comment ' + shot.hits.comment + ')');
    return itemOf(shot, lc.sub);
  }
  async function runOne(raw, n, second) {
    try { return await doOne(raw, n, second); }
    catch (e) {
      const m = { post: raw.post || '', comment: raw.kind === 'post' ? '' : (raw.comment || ''), date: raw.date || '' };
      if (e.net) { if (e.proxy) await proxyTrouble(); return { miss: { ...m, reason: 'Network or proxy problem: ' + String(e.message).slice(0, 120), retry: true } }; }
      if (e.slow) { await sleep(20000); return { miss: { ...m, reason: 'Reddit asked us to slow down. Tried again later.', retry: true } }; }
      return { miss: { ...m, reason: 'Could not check on Reddit (' + String(e.message).slice(0, 100) + ')', retry: true } };
    }
  }
  const stopped = async () => { try { const st = await sb('/rest/v1/report_jobs?id=eq.' + job.id + '&select=status'); if (st && st[0] && st[0].status !== 'running') { stopAs = st[0].status; return true; } } catch {} return false; };

  try {
    await say('starting', 'Getting the browser ready');
    await proxySettings();
    const tryProxy = async () => { // true when this proxy answers quickly
      if (relay) { try { relay.close(); } catch {} relay = null; }
      if (PROXY) { try { relay = await startRelay(PROXY); log('proxy relay on port', relay.port); } catch (e) { log('proxy relay could not start:', String(e.message).slice(0, 120)); } }
      try { const r = await curl('https://api.ipify.org', { json: false, maxTime: 15 }); const ok = r.status === 200 && /\d/.test(r.body); log('exit IP seen by the internet:', r.body.trim() || '(none)', PROXY ? '(through proxy)' : '(NO proxy set)'); return ok; } catch (e) { log('IP test failed:', e.message); return false; }
    };
    let ipOk = await tryProxy();
    if (!ipOk && PROXY_BACKUP && PROXY_BACKUP !== PROXY) { log('the first proxy did not answer, using the backup proxy'); PROXY = PROXY_BACKUP; ROTATE = ''; ipOk = await tryProxy(); }
    if (PROXY && !ipOk && ROTATE && await rotate()) ipOk = await tryProxy();
    if (PROXY && ipOk && relay) alertOk('proxy');
    if (PROXY && (!ipOk || !relay)) { log('THE PROXY IS NOT WORKING, so this run goes without it'); alertSet('proxy', 'The proxy for reports is not working', 'Reports are being made without it, so Reddit blocks more screenshots and more items are typed up. Check the proxy is paid and on, and that its login and address in Settings are right.'); PROXY = ''; if (relay) { try { relay.close(); } catch {} relay = null; } }
    await openBrowser();
    const retryList = [];
    for (let i = 0; i < pairs.length; i++) {
      if (await stopped()) break;
      const raw = pairs[i];
      if (raw.skip) { done = i + 1; missing.push({ post: raw.post || '', comment: raw.kind === 'post' ? '' : raw.comment || '', date: raw.date || '', reason: String(raw.skip) }); continue; } // listed by the website with its reason
      await say('capturing', 'Item ' + (i + 1) + ' of ' + total + ': ' + (raw.kind === 'post' ? 'post' : 'comment') + (raw.sub ? ' in r/' + raw.sub : ''));
      const r = await runOne(raw, i + 1, false);
      done = i + 1;
      if (r.item) { items.push(r.item); sincePartial++; }
      else if (r.miss.retry) { retryList.push({ raw, n: i + 1, first: r.miss }); log(done + '/' + total, 'will try again:', r.miss.reason.slice(0, 120)); }
      else { missing.push(r.miss); log(done + '/' + total, 'not included:', r.miss.reason.slice(0, 120)); }
      await patchJob(job.id, { progress: done, included: items.length }).catch(() => {});
      if (sincePartial >= 5 || (sincePartial && Date.now() - lastPartial > 180000)) await savePartial();
    }
    // second go for what failed for a passing reason (network, proxy, Reddit busy, not sure): new IP, then try again
    if (retryList.length && !stopAs) {
      await say('retrying', 'Trying ' + pl2(retryList.length, 'item') + ' again');
      if (!(await rotate())) await sleep(+process.env.RETRY_WAIT_MS || 30000);
      shotFails = 0;
      for (let k = 0; k < retryList.length; k++) {
        if (await stopped()) break;
        const { raw, n, first } = retryList[k];
        await say('retrying', 'Second try ' + (k + 1) + ' of ' + retryList.length);
        const r = await runOne(raw, n, true);
        if (r.item) items.push(r.item);
        else missing.push({ ...r.miss, reason: r.miss.retry ? r.miss.reason + (r.miss.reason === first.reason ? '' : ' (first try: ' + first.reason.slice(0, 120) + ')') : r.miss.reason });
      }
    }
  } catch (e) { fatal = e; console.error(e); }
  finally { await closeBrowser(); if (relay) { try { relay.close(); } catch {} } }

  if (stopAs) { log('stopped from the website (' + stopAs + ') after ' + done + ' of ' + total); if (items.length) await savePartial(); return; }
  if (fatal) { // whatever was not reached is listed, so nothing silently disappears
    const seen = new Set(items.concat(missing).map((x) => RULES.keyOf(x.comment || x.post)));
    pairs.forEach((raw) => { const k = RULES.keyOf(raw.kind === 'post' ? raw.post : raw.comment); if (!seen.has(k)) missing.push({ post: raw.post || '', comment: raw.kind === 'post' ? '' : raw.comment || '', date: raw.date || '', reason: 'Not reached: the report stopped (' + String(fatal.message || fatal).slice(0, 120) + ')', retry: true }); });
  }
  const retryable = missing.filter((x) => x.retry).length, escalate = !LOCAL && retryable > 0 && process.env.ESCALATE !== '0';
  const CT = counts(items), stats = { ...CT, missing: missing.length, typed: items.filter((x) => x.typed && !x.gone).length };
  await say('building', 'Building the PDF');
  let saved = null;
  try { saved = await savePdf(job, PDF.reportHtml(job, items, missing, { ...meta, final: true }), items.length ? 'report' : 'partial'); }
  catch (e) { log('PDF could not be made:', e.message); fatal = fatal || e; }
  const skipped = missing.map((m) => ({ post: m.post, comment: m.comment, reason: m.reason, ...(m.retry ? { retry: true } : {}) }));
  if (!items.length || !saved) {
    await patchJob(job.id, { status: 'failed', retry_local: escalate, stage: 'failed', detail: null, stats, skipped, included: 0, progress: total, finished_at: new Date().toISOString(), ...(saved ? { partial_path: saved.objPath } : {}),
      note: (fatal ? 'The report stopped: ' + String(fatal.message || fatal).slice(0, 160) + '. ' : '') + (escalate ? 'GitHub could not open ' + pl2(retryable, 'page') + '. Your computer will try next (it needs the Keep_running window open).' : 'Nothing could be included. The reasons are listed below.') });
    return;
  }
  const parts = [CT.live + ' live' + (CT.deleted ? ', ' + CT.deleted + ' deleted' : '') + ' included'];
  if (stats.typed) parts.push(stats.typed + ' typed up from Reddit data because a screenshot was not possible (marked in the PDF)');
  if (missing.length) parts.push(pl2(missing.length, 'item') + ' not included, see the last page' + (escalate ? '. Your computer will try to add ' + (retryable === 1 ? 'it' : 'them') + ' (Keep_running window)' : ''));
  // Final check: anything left out that is not proven deleted needs a person (open the link, add a screenshot or mark it).
  const needCheck = (skipped || []).filter((s) => /^Needs manual check/i.test(String(s.reason || '')));
  if (needCheck.length) {
    parts.push('Needs your check (' + needCheck.length + ')');
    alertSet('report_check_' + String(job.id).slice(0, 8), 'Report needs your check (' + needCheck.length + ')', 'Report "' + (job.title || '') + '": ' + pl2(needCheck.length, 'item') + ' could not be proven live or deleted to a logged-out visitor (Reddit currently hides many comments from logged-out visitors). Open each link and check it; the PDF can still be downloaded.', 'warning');
  }
  if (kws.length && noHit) parts.push(pl2(noHit, 'comment') + ' did not show the highlight word');
  if (fatal) parts.push('the report stopped early (' + String(fatal.message || fatal).slice(0, 100) + '), so this is everything done before that');
  await patchJob(job.id, { status: 'done', retry_local: escalate, file_path: saved.objPath, partial_path: null, stage: 'done', detail: null, stats, included: items.length, skipped, progress: total, finished_at: new Date().toISOString(), note: parts.join('. ') + '.' });
  log('report saved:', items.length, 'included,', missing.length, 'not included,', Math.round(saved.size / 1024), 'KB');
}
const pl2 = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

/* ---------------- page checks: the conclusive answer for links that are "Being confirmed" ----------------
   When Reddit's data feed cannot tell (it often leaves out replies), the link itself is opened as a logged-out visitor
   (the same way the reports do it) and that answer is saved for everyone. No screenshot, a few seconds per link. */
// Reddit's own message in place of the post: nobody can see the work any more
const pageText = (page) => page.evaluate(() => (document.body ? document.body.innerText : '')).then((t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 3000)).catch(() => '');
async function pageVerdict(page, url, kind, tag, saved = '') {
  await openPage(page, toBase(url, BASE), tag);
  const nothing = async (what) => { const t = await pageText(page), m = t.match(RULES.PAGE_GONE); return m ? { s: 'removed', why: 'Reddit says: ' + m[0].slice(0, 70) } : { s: 'unknown', why: what + '; the page says: ' + t.slice(0, 90) }; };
  if (kind === 'post') {
    const el = await pick(page, LAYOUTS.modern.post, 25000).catch(() => null);
    if (!el) return nothing('the post was not on the page');
    await page.waitForTimeout(500);
    const info = await readEl(el, 'post'), seen = RULES.pageSeen(info);
    if (seen === 'unknown' && /^\[deleted\]$/i.test(info.author || '')) return String(saved || '').trim().length >= 15 // its profile is gone: is its text gone too?
      ? { s: 'removed', why: 'the post had text when it was published and shows none now' } : { s: 'live', score: null };
    return seen === 'removed' ? { s: 'removed', why: 'the post' } : seen === 'live' ? { s: 'live', score: /^-?\d+$/.test(String(info.score)) ? +info.score : null } : { s: 'unknown', why: 'the post had no text on the page' };
  }
  const cid = commentId(page.url()) || commentId(url);
  if (!cid) return { s: 'unknown', why: 'no comment id in the link' };
  const el = await pick(page, LAYOUTS.modern.comment(cid), 25000).catch(() => null);
  if (!el) return nothing('the comment was not on its own page');
  await page.waitForTimeout(500);
  const info = await readEl(el, 'comment'), seen = RULES.pageSeen(info);
  if (seen === 'removed') return { s: 'removed', why: 'on the comment\'s own page' };
  const pe = await pick(page, LAYOUTS.modern.post, 8000).catch(() => null);
  if (pe && RULES.pageSeen(await readEl(pe, 'post')) === 'removed') return { s: 'removed', why: RULES.POST_GONE_WHY };
  return seen === 'live' ? { s: 'live', score: /^-?\d+$/.test(String(info.score)) ? +info.score : null } : { s: 'unknown', why: 'the comment had no text on the page' };
}
async function confirmLinks() {
  if (LOCAL || process.env.CONFIRM === '0') return 0; // your own logged-in browser sees your own removed comments as live
  let rows = [];
  try {
    const pz = new Set(((await sb('/rest/v1/brands?select=id&paused_at=not.is.null').catch(() => [])) || []).map((b) => b.id));
    const now = new Date().toISOString();
    rows = ((await sb('/rest/v1/pieces?select=id,kind,url,hist,published_at,brand_id,score,body&url=not.is.null&published_at=not.is.null&or=(and(status.eq.checking,confirm_at.is.null),and(status.in.(checking,live,removed),confirm_at.lt.' + now + '))&order=published_at.desc&limit=' + (+process.env.CONFIRM_MAX || 40))) || []).filter((r) => !pz.has(r.brand_id));
  } catch (e) { log('page checks: the links could not be read:', String(e.message).slice(0, 120)); return 0; }
  if (!rows.length) return 0;
  log('page checks:', rows.length, 'link(s) are being confirmed');
  let relay = null, browser = null, done = 0;
  try {
    await proxySettings();
    if (PROXY) { try { relay = await startRelay(PROXY); } catch { relay = null; } }
    const largs = ['--disable-blink-features=AutomationControlled', '--disable-background-networking'].concat(relay ? ['--proxy-server=socks5://127.0.0.1:' + relay.port] : []);
    try { browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chromium', args: largs }); } catch { browser = await chromium.launch({ args: largs }); }
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1400 }, locale: 'en-US', userAgent: UA_WEB });
    await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    const page = await ctx.newPage(); page.setDefaultNavigationTimeout(60000);
    let fails = 0;
    for (const r of rows) {
      const t0 = Date.now();
      await sb('/rest/v1/pieces?id=eq.' + r.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { confirm_at: new Date(t0 + 10 * 60e3).toISOString() } }).catch(() => {}); // not again for 10 minutes, even if this run stops
      let v;
      for (let go = 0; go < 2; go++) { // a proxy hiccup is tried once more straight away
      try { v = await pageVerdict(page, r.url, r.kind === 'post' ? 'post' : 'comment', 'confirm_' + r.id.slice(0, 8), r.body); fails = 0; break; }
      catch (e) { v = { s: 'unknown', why: String(e.message).split('\n')[0].slice(0, 140) }; if (e.proxy || e.blocked) { fails++; if (e.proxy && ROTATE) await rotate(); } if (!e.proxy) break; }
      }
      const hist = Array.isArray(r.hist) ? r.hist : [], t = Date.now();
      let tries = 0; for (let i = hist.length - 1; i >= 0 && /^page check: not possible/.test(String((hist[i] || {}).m || '')); i--) tries++;
      const wait = [5, 10, 20, 60][tries] || 120; // minutes: quick at first, then every 2 hours
      const entry = v.s === 'live' ? { t, s: 'live', m: 'page check: seen live by a logged-out visitor' } : v.s === 'removed' ? { t, s: 'removed', m: 'page check: shown as [removed] to a logged-out visitor (' + v.why + ')' } : { t, s: 'checking', m: 'page check: not possible this time (' + v.why + '), tried again in ' + (wait >= 60 ? wait / 60 + ' hours' : wait + ' minutes') };
      const nh = [...hist, entry].slice(-400), st = RULES.truthOf(nh, r.published_at, t).s;
      await sb('/rest/v1/pieces?id=eq.' + r.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: st, hist: nh, last_check: new Date(t).toISOString(), confirm_at: v.s === 'unknown' ? new Date(t + wait * 60e3).toISOString() : null, ...(v.score != null ? { score: v.score } : {}) } }).catch((e) => log('page check not saved:', e.message));
      done++; log('page check', done + '/' + rows.length, r.kind, '->', v.s, v.s === 'unknown' ? '(' + v.why + ')' : '');
      if (fails >= 4) { log('page checks: Reddit keeps blocking, the rest wait for the next run'); break; }
      await sleep(GAP_MS);
    }
  } catch (e) { log('page checks stopped:', String(e.message).slice(0, 160)); }
  finally { if (browser) await browser.close().catch(() => {}); if (relay) relay.close(); }
  return done;
}

async function loginOnly() { // opens your real Brave (no automation at all) with the reports profile so you can log in like normal
  const exe = findBrowser();
  if (!exe) { console.error('Brave was not found. Put its path in settings.env as BROWSER_PATH=...'); process.exit(1); }
  fs.mkdirSync(PROFILE, { recursive: true });
  const child = spawn(exe, ['--user-data-dir=' + PROFILE, '--no-first-run', '--no-default-browser-check', 'https://www.reddit.com/login'], { stdio: 'ignore' });
  log('Brave opened. Log in to Reddit there like normal, then CLOSE the window. Your login is remembered for the reports.');
  await new Promise((r) => child.on('exit', r));
  log('Done. Next, double-click Keep_running.bat');
}
async function testBrowser() { // quick check that the browser starts and Reddit shows you as logged in
  const exe = findBrowser();
  if (!exe) { console.error('Brave was not found. Put its path in settings.env as BROWSER_PATH=...'); return; }
  log('Brave found at', exe, '| profile folder:', PROFILE);
  let own;
  try { own = await openOwnBrowser({ exe, profile: PROFILE, headless: process.env.HEADLESS === '1', url: 'https://www.reddit.com/' }); } catch (e) { console.error('FAILED:', e.message); return; }
  try {
    log('Brave started and answered. Good.');
    const ctx = own.browser.contexts()[0] || await own.browser.newContext();
    const pg = ctx.pages()[0] || await ctx.newPage();
    await pg.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(4000);
    const info = await pg.evaluate(() => ({ title: document.title, loggedIn: !!document.querySelector('[id*="expand-user-drawer"], faceplate-tracker[source="user_menu"], #USER_DROPDOWN_ID, [aria-label="Open user menu"], [data-testid="user-drawer-button"]'), text: (document.body ? document.body.innerText : '').slice(0, 120).replace(/\s+/g, ' ') }));
    log('Reddit page title:', info.title);
    log(info.loggedIn ? 'Reddit looks LOGGED IN.' : 'Could not see a logged-in Reddit menu (you may be logged out, or Reddit looks different). First text on the page: ' + info.text);
  } catch (e) { console.error('The browser started but Reddit did not load:', e.message); }
  finally { await own.browser.close().catch(() => {}); killTree(own.child); }
}
async function main() {
  if (process.argv.includes('--login')) { await loginOnly(); return; }
  if (process.argv.includes('--test')) { await testBrowser(); return; }
  if (process.argv.includes('--confirm')) { const n = await confirmLinks(); log('page checks done:', n); return; }
  if (process.argv.includes('--watch')) { // keep running and check every minute
    log('Watching for reports that GitHub could not finish. Leave this window open (you can minimise it).');
    let idle = 0;
    for (;;) {
      let did = false;
      try { did = await once(); } catch (e) { log('could not reach the database, will try again:', String(e.message).slice(0, 100)); }
      if (did) idle = 0; else if (++idle % 10 === 0) log('still watching, nothing waiting');
      await sleep(60000);
    }
  }
  const any = await once();
  if (!any) log('nothing waiting');
}
async function once() {
  let any = false;
  for (let i = 0; i < 20; i++) { // one run works through every waiting report
    const job = await claim();
    if (!job) break;
    any = true;
    log('making report', job.id, '-', job.title, '-', (job.pairs || []).length, 'engagements');
    try { await runJob(job); }
    catch (e) { console.error(e); await patchJob(job.id, { status: 'failed', retry_local: !LOCAL && process.env.ESCALATE !== '0', note: 'The report stopped: ' + String(e.message || e).slice(0, 200) + (LOCAL ? '' : ' Your computer will try next.'), finished_at: new Date().toISOString() }).catch(() => {}); process.exitCode = 1; }
  }
  for (let i = 0; i < 20; i++) { // then the searches from Find posts
    const fj = await claimFind();
    if (!fj) break;
    any = true;
    log('finding posts', fj.id, '-', fj.brand_name, '-', (fj.keywords && fj.keywords.topics || []).length, 'keywords');
    try { await runFind(fj); }
    catch (e) { console.error(e); await patchFind(fj.id, { status: 'failed', retry_local: !LOCAL && process.env.ESCALATE !== '0', note: 'The search stopped: ' + String(e.message || e).slice(0, 200) + (LOCAL ? '' : ' Your computer will try next.'), finished_at: new Date().toISOString() }).catch(() => {}); process.exitCode = 1; }
  }
  try { if (await confirmLinks()) any = true; } catch (e) { console.error(e); } // then the links that are "Being confirmed"
  return any;
}
if (process.argv[1] && process.argv[1].endsWith('report.mjs')) main();
