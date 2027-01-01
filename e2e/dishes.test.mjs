import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { hers } from './hers.mjs'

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

// Her local date is a day ahead of the UTC date at this moment.
const NOW = new Date('2026-03-10T12:00:00Z')
const TODAY = '2026-03-11'

// A fresh browser profile and server for each test, with any meals already saved.
async function open(saved) {
  const server = await serve(dist)
  onTestFinished(server.stop)
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(server.url)
  if (saved) {
    await page.evaluate((list) => localStorage.setItem('katori.meals', JSON.stringify(list)), saved)
    await page.reload()
  }
  return { server, context, page }
}

const meal = (over) => ({ name: '', carbs: 30, calories: null, note: '', date: TODAY, ...over })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()
const see = (page, text) => page.getByText(text).first().waitFor()
const stored = async (page) =>
  hers(await page.evaluate(() => JSON.parse(localStorage.getItem('katori.meals') ?? '[]')))
const saved = (page) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe('Saved')
const body = (page) => page.locator('body').innerText()
const values = (page, ...labels) => Promise.all(labels.map((label) => field(page, label).inputValue()))
const BOXES = ['Carbs (g)', 'Name', 'Food notes', 'Calories (kcal)']
const dishes = (page) => page.getByRole('list', { name: 'Dishes in this meal' }).getByRole('listitem')
// Resolves once the service worker is active, as in save.test.mjs, which does not export it.
const workerReady = (page) =>
  page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 5000)),
    ]),
  )
// Past the half second in which a second tap on the same spot is dropped.
const settle = (page) => page.waitForTimeout(600)

async function choose(page, name) {
  await field(page, 'Dish name').fill(name)
  await page.getByRole('button', { name: new RegExp(name) }).click()
}
async function find(page, name) {
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await choose(page, name)
}
async function another(page, name) {
  await tap(page, 'Add another dish')
  await settle(page)
  await choose(page, name)
}
// Dal, then `second`, on the Save screen.
async function both(page, second = 'Sample roti') {
  await find(page, 'Sample dal')
  await another(page, second)
  if (second === 'Sample halwa') {
    await tap(page, 'Add another dish')
    await settle(page)
  }
  await tap(page, 'Next')
  await heading(page, 'Save this meal')
  await settle(page)
}

const BOTH = {
  name: 'Sample dal + Sample roti',
  carbs: 35,
  calories: 240,
  note: 'Sample dal: 1 × small bowl, Estimate; Sample roti: 1 × piece, Label',
  date: TODAY,
}

test('two dishes are one meal in seven taps, and one dish still takes five', async () => {
  const { page } = await open()
  let taps = 0
  await page.exposeFunction('tapped', () => taps++)
  await page.evaluate(() => addEventListener('click', () => window.tapped(), true))

  await find(page, 'Sample dal')
  await see(page, 'about 15 g')
  await another(page, 'Sample roti')
  await see(page, 'about 20 g')
  await tap(page, 'Next')
  await settle(page)
  expect((await dishes(page).allInnerTexts()).join()).toMatch(
    /Sample dal[\s\S]*15 g[\s\S]*Sample roti[\s\S]*20 g/,
  )
  await see(page, 'Total about 35 g')
  await tap(page, 'Save')
  await saved(page)
  expect(taps).toBe(7)
  expect(await stored(page)).toEqual([BOTH])

  taps = 0
  await find(page, 'Sample dal')
  await tap(page, 'Next')
  await tap(page, 'Save')
  await saved(page)
  expect(taps).toBe(5)
  expect((await stored(page))[0]).toEqual(
    meal({ name: 'Sample dal', carbs: 15, calories: 120, note: '1 × small bowl, Estimate' }),
  )
})

test('the saved meal is one entry: the sum of the dishes, named and noted by dish', async () => {
  const { page } = await open()
  await find(page, 'Sample dal')
  await tap(page, 'More')
  await see(page, 'about 23 g')
  await another(page, 'Sample roti')
  // The first dish and the total so far are in sight while she picks the next.
  await tap(page, 'Back')
  expect(await dishes(page).count()).toBe(1)
  await see(page, 'Total about 23 g')
  await choose(page, 'Sample roti')
  await tap(page, 'Next')
  expect(await values(page, ...BOXES)).toEqual([
    '43',
    'Sample dal + Sample roti',
    'Sample dal: 1.5 × small bowl, Estimate; Sample roti: 1 × piece, Label',
    '300',
  ])
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toHaveLength(1)
})

test('she can take a dish out, before the Save screen and on it', async () => {
  const { page } = await open()
  await find(page, 'Sample dal')
  await another(page, 'Sample roti')
  await another(page, 'Sample lassi')
  await tap(page, 'Add another dish')
  await settle(page)
  await see(page, 'Total about 51 g')
  await tap(page, 'Remove Sample lassi')
  await see(page, 'Total about 35 g')
  await settle(page)
  await tap(page, 'Next')
  await settle(page)
  await field(page, 'Carbs (g)').fill('99')
  await tap(page, 'Remove Sample roti')
  // Her number was for the dishes as they were, so it goes with the dish.
  expect(await values(page, ...BOXES)).toEqual(['15', 'Sample dal', '1 × small bowl, Estimate', '120'])
  await see(page, 'Total about 15 g')
  await settle(page)
  await tap(page, 'Remove Sample dal')
  await heading(page, 'Find a dish')
  expect(await dishes(page).count()).toBe(0)
})

test('a dish with unknown carbs is named and left out, never counted as 0', async () => {
  const { page } = await open()
  await both(page, 'Sample halwa')
  await see(page, 'Total about 15 g, without Sample halwa')
  expect((await dishes(page).nth(1).innerText()).toLowerCase()).toContain('not known')
  expect(await body(page)).not.toMatch(/\b0 g/)
  expect(await values(page, 'Carbs (g)', 'Calories (kcal)')).toEqual(['', '470'])
  await tap(page, 'Save')
  expect(await stored(page)).toEqual([])
  await heading(page, 'Save this meal')

  // She types that dish's carbs.
  await field(page, 'Carbs in Sample halwa (g)').fill('12.5')
  await see(page, 'Total about 27.5 g')
  expect(await body(page)).not.toContain('without Sample halwa')
  expect(await values(page, ...BOXES)).toEqual([
    '27.5',
    'Sample dal + Sample halwa',
    'Sample dal: 1 × small bowl, Estimate; Sample halwa: Carbs typed in',
    '',
  ])
  await field(page, 'Carbs in Sample halwa (g)').fill('')
  expect(await field(page, 'Carbs (g)').inputValue()).toBe('')

  // Or takes it out.
  await tap(page, 'Remove Sample halwa')
  expect(await values(page, 'Carbs (g)', 'Calories (kcal)')).toEqual(['15', '120'])
  await tap(page, 'Save')
  await saved(page)
})

test("or she types the meal's carbs herself, and calories stay not known", async () => {
  const { page } = await open()
  await both(page, 'Sample halwa')
  await field(page, 'Carbs (g)').fill('40')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([
    meal({
      name: 'Sample dal + Sample halwa',
      carbs: 40,
      note: 'Sample dal: 1 × small bowl; Sample halwa: 1 × bowl',
    }),
  ])
})

test("one dish's unknown calories leave the meal's not known", async () => {
  const { page } = await open()
  await both(page, 'Sample idli')
  expect(await values(page, 'Carbs (g)', 'Calories (kcal)')).toEqual(['24', ''])
})

test("changing the meal's carbs by hand clears the calories and the source words", async () => {
  const { page } = await open()
  await both(page)
  await field(page, 'Carbs (g)').fill('30')
  expect(await values(page, 'Food notes', 'Calories (kcal)')).toEqual([
    'Sample dal: 1 × small bowl; Sample roti: 1 × piece',
    '',
  ])
})

test('a dish she types herself can be one of several', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Made-up stew')
  await tap(page, 'Not here? Type the carbs yourself')
  await field(page, 'Carbs in grams').fill('8')
  await another(page, 'Sample dal')
  await tap(page, 'Next')
  expect(await values(page, ...BOXES)).toEqual([
    '23',
    'Made-up stew + Sample dal',
    'Made-up stew: Carbs typed in; Sample dal: 1 × small bowl, Estimate',
    '',
  ])
})

test('with a typed dish first, changing the carbs still clears every source word', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Made-up stew')
  await tap(page, 'Not here? Type the carbs yourself')
  await field(page, 'Carbs in grams').fill('8')
  await another(page, 'Sample dal')
  await another(page, 'Sample roti')
  await tap(page, 'Next')
  await settle(page)
  await field(page, 'Carbs (g)').fill('30')
  expect(await field(page, 'Food notes').inputValue()).toBe(
    'Made-up stew: Carbs typed in; Sample dal: 1 × small bowl; Sample roti: 1 × piece',
  )
})

test('going back keeps the dishes, or asks before leaving them', async () => {
  const { page } = await open()
  await both(page)
  await tap(page, 'Back')
  await heading(page, 'Find a dish')
  expect(await dishes(page).count()).toBe(2)

  await settle(page)
  await tap(page, 'Back')
  await heading(page, 'Leave these dishes?')
  await see(page, 'Sample dal')
  await see(page, 'Sample roti')
  await tap(page, 'Keep them')
  expect(await dishes(page).count()).toBe(2)

  // Leaving the page asks too, where the browser allows it.
  const asks = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  expect(await asks()).toBe(true)

  await tap(page, 'Back')
  await tap(page, 'Leave them')
  await heading(page, 'Add a meal')
  expect(await asks()).toBe(false)
  await tap(page, 'Find a dish')
  expect(await dishes(page).count()).toBe(0)
})

test('repeat, sugar reading, change, delete and undo all work on it, offline', async () => {
  const { server, context, page } = await open()
  await workerReady(page)
  await server.stop()
  await context.setOffline(true)
  await page.reload()
  await both(page)
  await tap(page, 'Save')
  await saved(page)
  await page.reload()

  await page.getByRole('list', { name: 'Usual meals' }).getByRole('button').click()
  await see(page, '35 g carbs')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([BOTH, BOTH])

  await tap(page, 'Past meals')
  const past = page.getByRole('list', { name: 'Past meals' }).getByRole('button')
  await past.first().click()
  await settle(page)
  await tap(page, 'mg/dL')
  await field(page, 'Sugar reading (mg/dL)').fill('120')
  await field(page, 'Carbs (g)').fill('38')
  await tap(page, 'Save')
  await see(page, 'Saved')
  expect((await stored(page))[0]).toMatchObject({
    name: BOTH.name,
    carbs: 38,
    note: 'Sample dal: 1 × small bowl; Sample roti: 1 × piece',
    sugar: { value: '120', unit: 'mg/dL' },
  })
  await settle(page)
  await past.first().click()
  await settle(page)
  await tap(page, 'Delete')
  expect(await stored(page)).toEqual([BOTH])
  await settle(page)
  await tap(page, 'Undo')
  expect(await stored(page)).toHaveLength(2)
})

test('a meal saved before still opens and saves as it was', async () => {
  const old = meal({ name: 'Old soup', carbs: 12, note: '1 × cup, Label; with bread, Label torn off' })
  const { page } = await open([old])
  await tap(page, 'Past meals')
  await page.getByRole('list', { name: 'Past meals' }).getByRole('button').click()
  expect(await values(page, ...BOXES)).toEqual(['12', 'Old soup', old.note, ''])
  await settle(page)
  await field(page, 'Carbs (g)').fill('13')
  expect(await field(page, 'Food notes').inputValue()).toBe('1 × cup; with bread, Label torn off')
})

test('no screen for several dishes says anything about a dose', async () => {
  const { page } = await open()
  const none = async () => expect(await body(page)).not.toMatch(/dose|insulin|bolus|\bunits?\b/i)
  await both(page, 'Sample halwa')
  await none()
  await tap(page, 'Back')
  await none()
  await settle(page)
  await tap(page, 'Back')
  await none()
})
