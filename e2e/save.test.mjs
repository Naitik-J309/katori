import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

vi.setConfig({ testTimeout: 40_000 })

let temp
let dist
let browser

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'katori-e2e-'))
  dist = join(temp, 'dist')
  // vitest sets NODE_ENV to "test", which would not give the build she gets.
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ root, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = before
  }
  browser = await chromium.launch({ channel: 'chrome' })
}, 90_000)

afterAll(async () => {
  await browser?.close()
  if (temp) await rm(temp, { recursive: true, force: true })
})

async function serve(dir) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    const file = pathname === '/' ? '/index.html' : pathname
    try {
      const body = await readFile(join(dir, file))
      response.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      })
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://localhost:${server.address().port}/`
  const stop = () =>
    new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    })
  return { url, stop }
}

// A fresh browser profile and server for each test.
async function open(dir = dist) {
  const server = await serve(dir)
  onTestFinished(server.stop)
  const context = await browser.newContext()
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(server.url)
  return { server, context, page }
}

const fields = { name: 'Name', carbs: 'Carbs (g)', calories: 'Calories', note: 'Note', date: 'Date' }
const field = (page, key) => page.getByLabel(fields[key], { exact: true })
const meals = (page) => page.getByRole('list', { name: 'Saved meals' }).getByRole('listitem')
const press = (page) => page.getByRole('button', { name: 'Save', exact: true }).click()

async function fill(page, meal) {
  for (const key of Object.keys(fields)) await field(page, key).fill(meal[key] ?? '')
}

async function typed(page) {
  const values = {}
  for (const key of Object.keys(fields)) values[key] = await field(page, key).inputValue()
  return values
}

const status = (page, text) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe(text)
const count = (page, n) => expect.poll(() => meals(page).count(), { timeout: 3000 }).toBe(n)

async function save(page, meal) {
  await fill(page, meal)
  await press(page)
  await status(page, 'Saved')
}

// Resolves once the service worker is active.
const workerReady = (page) =>
  page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 5000)),
    ]),
  )

const soup = {
  name: 'Lentil soup',
  carbs: '42',
  calories: '310',
  note: 'with lemon',
  date: '2026-01-15',
}

test('with the internet cut, a saved meal is still there after a reload', async () => {
  const { server, context, page } = await open()
  await save(page, soup)
  await workerReady(page)

  await server.stop()
  await context.setOffline(true)
  await page.reload()

  await count(page, 1)
  const text = await meals(page).innerText()
  for (const part of ['Lentil soup', 'Carbs: 42 g', 'Calories: 310', 'with lemon', '2026-01-15']) {
    expect(text).toContain(part)
  }
})

test('only carbs is required, and unknown calories stay unknown, never 0', async () => {
  const { page } = await open()
  await save(page, { carbs: '30' })
  await page.reload()

  await count(page, 1)
  const text = await meals(page).innerText()
  expect(text).toContain('Carbs: 30 g')
  expect(text).toContain('Calories: unknown')
  expect(text).not.toContain('Calories: 0')
})

test('an empty carbs number does not save, while a typed 0 does', async () => {
  const { page } = await open()
  const noCarbs = { ...soup, carbs: '' }
  await fill(page, noCarbs)
  await press(page)
  expect(await typed(page)).toEqual(noCarbs)
  await count(page, 0)

  await page.reload()
  await save(page, { name: 'Black tea', carbs: '0' })
  await count(page, 1)
  expect(await meals(page).innerText()).toContain('Carbs: 0 g')
})

test('a failed save says "Not saved" and keeps what she typed', async () => {
  const { page } = await open()
  await save(page, { name: 'Toast', carbs: '15' })
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('storage is full', 'QuotaExceededError')
    }
  })

  await fill(page, soup)
  await press(page)

  await status(page, 'Not saved')
  expect(await typed(page)).toEqual(soup)
  await count(page, 1)
  await page.reload()
  await count(page, 1)
  expect(await meals(page).innerText()).toContain('Toast')
})

test('a new app version never replaces the open one by itself', async () => {
  const copy = join(temp, 'next')
  await cp(dist, copy, { recursive: true })
  const { page } = await open(copy)
  await workerReady(page)
  await page.reload()
  await fill(page, soup)
  await page.evaluate(() => {
    window.stillOpen = true
  })
  const title = await page.title()

  const index = await readFile(join(copy, 'index.html'), 'utf8')
  await writeFile(join(copy, 'index.html'), index.replace(/<title>.*<\/title>/, '<title>Next</title>'))
  const worker = await readFile(join(copy, 'sw.js'), 'utf8')
  await writeFile(join(copy, 'sw.js'), `${worker}\n// next version\n`)
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update())

  const waiting = () =>
    page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))
  await expect.poll(waiting, { timeout: 5000 }).toBe(true)
  // Long enough for a worker that takes over by itself to have done it.
  await page.waitForTimeout(1500)

  expect(await waiting()).toBe(true)
  expect(await page.evaluate(() => window.stillOpen)).toBe(true)
  expect(await page.title()).toBe(title)
  expect(await typed(page)).toEqual(soup)
})
