// Makes the app icons (PNG, every size) from icons/icon.svg using the installed Edge. Run: node dev/make-icons.js
const { chromium } = require('@playwright/test')
const fs = require('fs'), path = require('path')
const dir = path.join(__dirname, '..', 'icons'), svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8')
;(async () => {
  const b = await chromium.launch({ channel: 'msedge' }), page = await b.newPage()
  const shot = async (size, file, maskable) => {
    // maskable icons keep the logo inside the safe circle (80%) on the brand's dark colour
    const inner = maskable ? Math.round(size * 0.62) : size
    const html = `<html><body style="margin:0;background:${maskable ? '#0E2A2E' : 'transparent'};width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</body></html>`
    await page.setViewportSize({ width: size, height: size }); await page.setContent(html)
    await page.screenshot({ path: path.join(dir, file), omitBackground: !maskable, clip: { x: 0, y: 0, width: size, height: size } })
  }
  for (const s of [48, 72, 96, 128, 144, 152, 180, 192, 256, 384, 512]) await shot(s, `icon-${s}.png`, false)
  await shot(192, 'maskable-192.png', true); await shot(512, 'maskable-512.png', true)
  await b.close(); console.log('icons made')
})()
