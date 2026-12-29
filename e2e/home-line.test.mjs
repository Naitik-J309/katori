// Pass check "Part 2b" (H1-H4): the home line shown in a browser tab. Made-up meals only.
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

vi.setConfig({ testTimeout: 40_000 })

let dist
let server
let url
let browser

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), 'katori-home-line-'))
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

const LINE = 'Add Katori to your Home Screen before saving meals: Safari and the app keep them separately.'
const soup = { name: 'Lentil soup', carbs: 42, calories: null, note: '', date: '2026-03-01' }

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const line = (page) => page.getByText(LINE, { exact: true })
const home = (page) => button(page, 'Add a meal').waitFor()
const stored = (page) => page.evaluate(() => localStorage.getItem('katori.meals'))

// The two ways an installed app says so.
const installed = {
  'display-mode': () => {
    const real = window.matchMedia.bind(window)
    window.matchMedia = (query) => {
      const list = real(query)
      if (query !== '(display-mode: standalone)') return list
      return Object.defineProperty(list, 'matches', { value: true })
    }
  },
  'navigator.standalone': () => Object.defineProperty(navigator, 'standalone', { value: true }),
}

async function open(meals = [], fake) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  onTestFinished(() => context.close())
  if (fake) await context.addInitScript(fake)
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(url)
  await page.evaluate((list) => localStorage.setItem('katori.meals', JSON.stringify(list)), meals)
  await page.reload()
  await home(page)
  return page
}

const there = async (page) => {
  await line(page).waitFor()
  await button(page, 'Close').waitFor()
}
const notThere = async (page) => {
  expect(await line(page).count()).toBe(0)
  expect(await button(page, 'Close').count()).toBe(0)
}

test('H1: a browser tab shows the line and "Close", with and without saved meals', async () => {
  for (const meals of [[], [soup]]) {
    await there(await open(meals))
  }
})

test.each(Object.keys(installed))('H2: the installed app (%s) never shows either', async (way) => {
  for (const meals of [[], [soup]]) {
    const page = await open(meals, installed[way])
    await notThere(page)
    await tap(page, 'Past meals')
    await tap(page, 'Back')
    await home(page)
    await notThere(page)
  }
})

test('H3: "Close" lasts until the next page load and changes no meal', async () => {
  const page = await open([soup])
  await there(page)
  const before = await stored(page)
  await tap(page, 'Close')
  await notThere(page)
  for (const screen of ['Past meals', 'Settings', 'Add a meal']) {
    await tap(page, screen)
    await tap(page, 'Back')
    await home(page)
    await notThere(page)
  }
  expect(await stored(page)).toBe(before)
  await page.reload()
  await there(page)
  expect(await stored(page)).toBe(before)
})

test('H4: the line is on home only and adds no status', async () => {
  const page = await open([soup])
  await there(page)
  expect(await page.getByRole('status').count()).toBe(1)
  for (const screen of ['Past meals', 'Settings', 'Add a meal']) {
    await tap(page, screen)
    await button(page, 'Back').waitFor()
    await notThere(page)
    await tap(page, 'Back')
    await there(page)
  }
})
