// Opens the live site (not signed in) and reports errors. Run: node dev/live-check.js
const { chromium } = require('@playwright/test')
;(async () => {
  const b = await chromium.launch({ channel: 'msedge' })
  for (const vp of [{ width: 1366, height: 860, n: 'desktop' }, { width: 390, height: 844, n: 'phone' }]) {
    const ctx = await b.newContext({ viewport: vp }), page = await ctx.newPage(), errs = []
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message))
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)) })
    await page.goto('https://monitor.vikoredditexperts.com/', { waitUntil: 'networkidle', timeout: 60000 })
    await page.waitForTimeout(3000)
    const r = await page.evaluate(async () => ({
      login: /comments stay up|sign in|password/i.test(document.body.innerText),
      sw: !!(await navigator.serviceWorker.getRegistration()),
      manifest: !!document.querySelector('link[rel=manifest]'),
      scripts: ['VIKO', 'RMPWA'].filter((k) => !window[k]),
      sideways: document.documentElement.scrollWidth > innerWidth + 1,
    }))
    console.log(vp.n, JSON.stringify(r), errs.length ? 'ERRORS: ' + errs.join(' | ') : 'no errors')
    await page.screenshot({ path: 'dev/test-results/live-' + vp.n + '.png' })
    await ctx.close()
  }
  await b.close()
})()
