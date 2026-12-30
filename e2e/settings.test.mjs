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

const HERS = {
  'katori.meals': JSON.stringify(MEALS),
  'katori.low': JSON.stringify([{ name: 'Glucose tablets', carbs: 15, note: '' }]),
  'katori.sugarUnit': 'mg/dL',
}
const stored = (page) =>
  page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage[key]])))
const ASK = 'Delete everything on this phone'
const DO = 'Delete everything'
// Past the half second in which a second tap on the same spot is dropped.
const settle = (page) => page.waitForTimeout(600)

async function ask(page) {
  await tap(page, 'Settings')
  await tap(page, ASK)
  await button(page, DO).waitFor()
  await settle(page)
}

test('it says that a copy in Safari is separate and has to be deleted there', async () => {
  const page = await open(HERS)
  await ask(page)
  await page.getByText('A copy opened in Safari is separate. Delete it there too.').waitFor()
})

test('it lists what goes and asks once more; Cancel and Back change nothing', async () => {
  const page = await open(HERS)
  await ask(page)
  const listed = await page.getByRole('listitem').allInnerTexts()
  expect(listed.join()).toMatch(/meals.*Low\? foods.*sugar unit.*food list/is)
  expect(await stored(page)).toEqual(HERS)
  await tap(page, 'Cancel')
  await button(page, ASK).waitFor()
  await settle(page)
  await tap(page, ASK)
  await tap(page, 'Back')
  await button(page, ASK).waitFor()
  expect(await stored(page)).toEqual(HERS)
})

test('after it, the app is empty, also after a reload', async () => {
  const page = await open(HERS)
  await ask(page)
  await tap(page, DO)
  await page.getByRole('heading', { name: 'No meals yet' }).waitFor()
  expect(await page.getByRole('status').innerText()).toBe('Deleted')
  expect(await stored(page)).toEqual({})
  await page.reload()
  await page.getByRole('heading', { name: 'No meals yet' }).waitFor()
  expect(await stored(page)).toEqual({})
  await settle(page)
  await tap(page, 'Low?')
  await page.getByText('You can add your own foods here.').waitFor()
})

test('a food list kept on the phone goes too', async () => {
  const page = await open(HERS)
  await page.evaluate(async () => (await caches.open('food-list')).put('/food-list.json', new Response('{}')))
  await ask(page)
  await tap(page, DO)
  await page.getByRole('heading', { name: 'No meals yet' }).waitFor()
  expect(await page.evaluate(() => caches.has('food-list'))).toBe(false)
})

test('when the phone refuses, it says so and stays', async () => {
  const page = await open(HERS)
  await ask(page)
  await page.evaluate(() => {
    Storage.prototype.clear = () => {
      throw new Error('refused')
    }
  })
  await tap(page, DO)
  await expect.poll(() => page.getByRole('status').innerText()).toBe('Not deleted')
  expect(await stored(page)).toEqual(HERS)
})

test.each([
  [320, 568],
  [390, 844],
])('a double tap on either button deletes nothing by itself, at %i by %i', async (width, height) => {
  const page = await open(HERS, { width, height })
  await tap(page, 'Settings')
  const box = await button(page, ASK).boundingBox()
  for (const x of [box.x + 6, box.x + box.width / 2, box.x + box.width - 6]) {
    const spot = [x, box.y + box.height / 2]
    await page.mouse.click(...spot)
    await page.mouse.click(...spot)
    await button(page, DO).waitFor()
    expect(await stored(page)).toEqual(HERS)
    await settle(page)
    await tap(page, 'Cancel')
    await settle(page)
  }
  // The first tap of the second one never lands where "Delete everything" was just asked for.
  await tap(page, ASK)
  const yes = await button(page, DO).boundingBox()
  expect(yes.y >= box.y + box.height || yes.y + yes.height <= box.y).toBe(true)
})
