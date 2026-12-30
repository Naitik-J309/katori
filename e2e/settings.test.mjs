// Settings: days with a meal saved, and deleting everything. Made-up meals and foods only.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }

vi.setConfig({ testTimeout: 60_000 })

let dist
let server
let url
let browser

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), 'katori-settings-'))
  // vitest sets NODE_ENV to "test", which would not give the build she gets.
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ root, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = before
  }
  server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    const file = pathname === '/' ? '/index.html' : pathname
    try {
      const body = await readFile(join(dist, file))
      response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://localhost:${server.address().port}/`
  browser = await chromium.launch({ channel: 'chrome' })
}, 90_000)

afterAll(async () => {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  if (dist) await rm(dist, { recursive: true, force: true })
})

// Kiritimati is 14 hours ahead, so her day is already the 11th.
const NOW = new Date('2026-03-10T12:00:00Z')
const meal = (date) => ({ name: 'Toast', carbs: 30, calories: null, note: '', date })
const MEALS = ['03-11', '03-11', '03-10', '03-05', '03-04', '02-26', '02-25'].map((day) =>
  meal(`2026-${day}`),
)

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()

async function open(store, size) {
  const context = await browser.newContext({
    timezoneId: 'Pacific/Kiritimati',
    viewport: size,
    serviceWorkers: 'block',
  })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  await page.evaluate((store) => {
    for (const [key, value] of Object.entries(store)) localStorage.setItem(key, value)
  }, store)
  await page.reload()
  return page
}

const text = (page) => page.locator('main').innerText()

test('Settings shows the days with a meal saved, in her own calendar days', async () => {
  const page = await open({ 'katori.meals': JSON.stringify(MEALS) })
  await tap(page, 'Settings')
  await page.getByRole('heading', { name: 'Days with a meal saved' }).waitFor()
  const shown = await text(page)
  expect(shown).toContain('Last 7 days: 3 of 7')
  expect(shown).toContain('7 days before: 2 of 7')
  expect(shown).not.toMatch(/coming next|streak|goal|remind|well done|great/i)
  await tap(page, 'Back')
  await button(page, 'Add a meal').waitFor()
})

test('a meal she deletes no longer counts', async () => {
  const page = await open({ 'katori.meals': JSON.stringify([meal('2026-03-11')]) })
  await tap(page, 'Past meals')
  await page.getByRole('list', { name: 'Past meals' }).getByRole('button').click()
  await page.waitForTimeout(600)
  await tap(page, 'Delete')
  await tap(page, 'Back')
  await tap(page, 'Settings')
  expect(await text(page)).toContain('Last 7 days: 0 of 7')
})

test('damaged meals are said to be unreadable, not counted as none', async () => {
  const page = await open({ 'katori.meals': '{' })
  await tap(page, 'Settings')
  await page.getByRole('heading', { name: "Saved meals can't be read" }).waitFor()
  expect(await text(page)).not.toContain('of 7')
})
