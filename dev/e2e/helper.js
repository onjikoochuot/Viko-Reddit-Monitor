// Shared helper for the browser tests: a small local web server and a page that uses the pretend Supabase. Nothing touches real data.
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = path.join(__dirname, '..', '..')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' }
let server, base
async function start() {
  server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no') }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res)
  })
  await new Promise((r) => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port
  return base
}
const stop = () => server && server.close()
// o: { theme, ui: 'new' | 'old', db: function run before the app starts (changes window.MOCK_DB) , role }
async function open(page, o = {}) {
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()) })
  const role = o.role || 'admin'
  const mock = fs.readFileSync(path.join(__dirname, '..', 'mock-supabase.js'), 'utf8') + ';MOCK_DB.profiles[0].role=' + JSON.stringify(role) + ';' + (o.db ? '(' + o.db.toString() + ')(MOCK_DB);' : '')
  await page.route(/supabase-js@[\d.]+\/dist\/umd\/supabase\.min\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: mock }))
  await page.route(/^https:\/\/(?!cdnjs|cdn\.jsdelivr)/, (r) => r.abort())
  await page.addInitScript((x) => { try { localStorage.setItem('rm_theme', x.theme || 'light'); if (x.ui === 'new') localStorage.setItem('rm_ui', 'new') } catch (e) {} }, { theme: o.theme, ui: o.ui })
  await page.goto(base + '/index.html' + (o.hash || ''))
  if (!o.hash) await page.waitForFunction(() => typeof draw === 'function' && typeof me !== 'undefined' && me && ST.brands && ST.brands.length > 0, null, { timeout: 15000 })
  return errors
}
module.exports = { start, stop, open, ROOT }
