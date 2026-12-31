import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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

let temp
let dist
let browser
// src/find/stored.ts as a script. No screen calls `keepList` yet, so the tests do.
let module

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'katori-list-'))
  dist = join(temp, 'dist')
  // vitest sets NODE_ENV to "test", which would not give the build she gets.
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ root, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
    const lib = { entry: join(root, 'src/find/stored.ts'), formats: ['iife'], name: 'foodList' }
    const built = await build({ configFile: false, logLevel: 'error', build: { write: false, lib } })
    module = [built].flat()[0].output[0].code
  } finally {
    process.env.NODE_ENV = before
  }
  browser = await chromium.launch({ channel: 'chrome' })
}, 90_000)

afterAll(async () => {
  await browser?.close()
  if (temp) await rm(temp, { recursive: true, force: true })
})

const food = (id, name) => ({
  id,
  name,
  other_names: [],
  unit: 'g',
  tag: 'Estimate',
  carbs_100g: 20,
  kcal_100g: null,
  missing: [],
  portions: [{ name: '1 cup', grams: 100, carbs: 20, calories: null, printed: false }],
  sources: { carbs: null, calories: null },
  count_by_portion: false,
  look: [],
})
// Made up.
const list = (name) => ({
  count: 1,
  credits: { made: `MADE UP credit for ${name}` },
  foods: [food('a', name)],
})

async function open() {
  const dir = await mkdtemp(join(temp, 'site-'))
  await cp(dist, dir, { recursive: true })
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
  const stop = () =>
    new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    })
  onTestFinished(stop)
  const context = await browser.newContext()
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(`http://localhost:${server.address().port}/`)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await page.addScriptTag({ content: module })
  return { dir, context, page, stop }
}

const keep = (page, value) => page.evaluate((value) => window.foodList.keepList(value), value)
const tap = (page, name) => page.getByRole('button', { name, exact: true }).click()

async function search(page, query) {
  await page.reload()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await page.getByLabel('Dish name', { exact: true }).fill(query)
}
const found = (page, name) => page.getByRole('button', { name: new RegExp(name) }).waitFor()
const noMatch = (page) => page.getByText('No match.').waitFor()

test('with no stored list, Find a dish has the samples', async () => {
  const { page } = await open()
  await search(page, 'Sample dal')
  await found(page, 'Sample dal')
  await page.getByText('SAMPLE source A (invented)').waitFor()
})

test('a stored list is searched in place of the samples, offline and after a reload', async () => {
  const { context, page, stop } = await open()
  await keep(page, list('Kept porridge'))
  await stop()
  await context.setOffline(true)
  await search(page, 'porridge')
  await found(page, 'Kept porridge')
  await page.getByText('MADE UP credit for Kept porridge').waitFor()
  await search(page, 'Sample dal')
  await noMatch(page)
})

test('a new list replaces the old whole; a damaged one changes nothing', async () => {
  const { page } = await open()
  await keep(page, list('Kept porridge'))
  await keep(page, list('Newer broth'))
  const half = list('Half list')
  half.foods.push({ ...food('b', 'Cut off'), portions: null })
  half.count = 2
  for (const bad of [half, { count: 0, credits: {}, foods: [] }, null]) {
    await expect(keep(page, bad)).rejects.toThrow('food list')
  }
  await search(page, 'broth')
  await found(page, 'Newer broth')
  await search(page, 'Half')
  await noMatch(page)
})

test('the stored list is still there after an app update', async () => {
  const { dir, page } = await open()
  await keep(page, list('Kept porridge'))
  const worker = await readFile(join(dir, 'sw.js'), 'utf8')
  const version = /^const version = '[0-9a-f]{16}'/
  expect(worker).toMatch(version)
  await writeFile(join(dir, 'sw.js'), worker.replace(version, "const version = '2222222222222222'"))
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update())
  await page.getByText('A new version is ready').waitFor({ timeout: 8000 })
  // The app reloads itself once the older version is deleted. search() reloads again, so wait for that
  // first: a reload asked for while another is under way can fail.
  const reloaded = page.waitForEvent('load')
  await tap(page, 'Update')
  await reloaded
  await expect
    .poll(() => page.evaluate(() => caches.keys()), { timeout: 8000 })
    .toEqual(expect.arrayContaining(['food-list', 'katori-2222222222222222']))
  await expect.poll(async () => (await page.evaluate(() => caches.keys())).length, { timeout: 8000 }).toBe(2)
  await search(page, 'porridge')
  await found(page, 'Kept porridge')
})

test('removing the stored list brings the samples back', async () => {
  const { page } = await open()
  await keep(page, list('Kept porridge'))
  await page.evaluate(() => window.foodList.removeStoredList())
  expect(await page.evaluate(() => caches.has('food-list'))).toBe(false)
  await search(page, 'Sample dal')
  await found(page, 'Sample dal')
})

test('a kept list that cannot be read is said on screen, with no samples', async () => {
  const { page } = await open()
  // Kept without the count of its foods, so the check refuses it.
  await page.evaluate(async () => {
    const cache = await caches.open('food-list')
    await cache.put('/food-list.json', new Response('{"credits":{},"foods":[]}'))
  })
  await page.reload()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await page.getByText('Food list can’t be read.').waitFor()
  expect(await page.getByText(/SAMPLE|Sample/).count()).toBe(0)
  await tap(page, 'Type the carbs yourself')
  await page.getByLabel('Carbs in grams').waitFor()
})

test('while the kept list is being read, no sample dish is offered', async () => {
  const { page } = await open()
  // Kept without the count of its foods, so the check refuses it.
  await page.evaluate(async () => {
    const cache = await caches.open('food-list')
    await cache.put('/food-list.json', new Response('{"credits":{},"foods":[]}'))
  })
  // Holds the read of the kept list back until `read()`.
  await page.addInitScript(() => {
    const match = caches.match.bind(caches)
    const held = new Promise((resolve) => {
      window.read = resolve
    })
    caches.match = (...args) => held.then(() => match(...args))
  })
  await search(page, 'Sample')
  expect(await page.getByText(/SAMPLE|Sample/).count()).toBe(0)
  await page.evaluate(() => window.read())
  await page.getByText('Food list can’t be read.').waitFor()
})
