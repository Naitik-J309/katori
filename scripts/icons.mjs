// Draws the app icons in public/ from scripts/icon.svg: node scripts/icons.mjs
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const svg = await readFile(new URL('icon.svg', import.meta.url), 'utf8')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
for (const size of [180, 192, 512]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`)
  await page.screenshot({ path: new URL(`../public/icon-${size}.png`, import.meta.url).pathname })
}
await browser.close()
