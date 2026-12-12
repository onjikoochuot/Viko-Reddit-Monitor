// Every page and brand panel, in both designs, light and dark, desktop and phone: no errors, no sideways scrolling, no duplicate buttons.
const { test, expect } = require('@playwright/test')
const { start, stop, open } = require('./helper')
test.beforeAll(start); test.afterAll(stop)
test.describe.configure({ timeout: 180000 })

const PANELS = ['', 'notes', 'drafts', 'add', 'import', 'archive', 'trash', 'round', 'deadlines']
for (const ui of ['old', 'new']) for (const theme of ['light', 'dark']) for (const [size, w, h] of [['desktop', 1366, 850], ['phone', 390, 844]]) {
  test(`all pages: ${ui} design, ${theme}, ${size}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    const errors = await open(page, { ui, theme })
    page.on('dialog', (d) => d.dismiss().catch(() => {}))
    const tabs = await page.evaluate(() => navTabs().map((t) => t[0]))
    const steps = tabs.map((t) => [t, '']).concat(PANELS.map((p) => ['brands', p, 1]))
    const bad = []
    for (const [t, p, brand] of steps) {
      await page.evaluate(([t, p, brand]) => { ST.tab = t; ST.bid = brand ? 'b1' : null; ST.panel = p; draw() }, [t, p, brand])
      await page.waitForTimeout(350)
      const r = await page.evaluate(() => {
        const vis = (e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 1 && b.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' }
        const over = document.documentElement.scrollWidth - innerWidth, wide = []
        if (over > 1) document.querySelectorAll('body *').forEach((e) => { const b = e.getBoundingClientRect(); if (b.right > innerWidth + 1 && vis(e) && wide.length < 4 && !e.closest('.scrollx')) wide.push(e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 40) + ' ' + Math.round(b.right)) })
        const seen = {}, dup = []
        document.querySelectorAll('button,a.btn,summary.btn').forEach((e) => {
          if (!vis(e)) return
          const txt = (e.innerText || e.title || '').trim().replace(/\s+/g, ' '), act = e.getAttribute('onclick') || e.getAttribute('href') || ''
          if (!txt) return
          const k = txt + ' => ' + act
          if (act && !/\bthis\b/.test(act) && seen[k]) dup.push(k); seen[k] = 1
          if (/^(Back|Hide|Show)$/.test(txt)) { const box = e.closest('.cb,header,main') || document.body, kk = txt + (txt === 'Back' ? '' : '@' + [...document.querySelectorAll('.cb,header,main')].indexOf(box)); if (seen[kk]) dup.push(txt + ' twice'); seen[kk] = 1 }
        })
        return { over, wide, dup }
      })
      const at = (brand ? 'brand/' + (p || 'main') : t)
      if (r.over > 1) bad.push(`${at}: ${r.over}px too wide: ${r.wide.join(' | ')}`)
      r.dup.forEach((d) => bad.push(`${at}: duplicate button: ${d}`))
      errors.splice(0).forEach((e) => bad.push(`${at}: ${e}`))
    }
    if (process.env.PAGES_OUT) require('fs').appendFileSync(process.env.PAGES_OUT, '## ' + [ui, theme, size].join(' ') + '\n' + bad.join('\n') + '\n')
    expect(bad).toEqual([])
  })
}
