import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
async function open(saved, dir = dist) {
  const server = await serve(dir)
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
const soup = meal({ name: 'Lentil soup', carbs: 42, note: 'with lemon', date: '2026-03-01' })

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const cards = (page) => page.getByRole('list', { name: 'Usual meals' }).getByRole('button')
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()
const see = (page, text) => page.getByText(text).first().waitFor()
const stored = async (page) =>
  hers(await page.evaluate(() => JSON.parse(localStorage.getItem('katori.meals') ?? '[]')))
const saved = (page) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe('Saved')

// From home to the save screen. No tap on the number box: it must already be focused.
async function add(page, digits) {
  await tap(page, 'Add a meal')
  await page.keyboard.type(digits)
  await tap(page, 'Next')
}

// Searches Find a dish for a made-up dish and opens it.
async function choose(page, name) {
  await field(page, 'Dish name').fill(name)
  await page.getByRole('button', { name: new RegExp(name) }).click()
}

// From home to a dish's amount view.
async function find(page, name) {
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await choose(page, name)
}

const values = (page, ...labels) => Promise.all(labels.map((label) => field(page, label).inputValue()))
const DISH_BOXES = ['Carbs (g)', 'Name', 'Food notes', 'Calories (kcal)', 'Date']

// Every later write to storage fails, as when the phone is full.
const fillStorage = (page) =>
  page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('storage is full', 'QuotaExceededError')
    }
  })

// Resolves once the service worker is active.
const workerReady = (page) =>
  page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 5000)),
    ]),
  )

test('with no meals yet, home shows the empty screen and its four buttons', async () => {
  const { page } = await open()
  await see(page, 'No meals yet')
  await see(page, 'Add a meal once. Next time, it is here.')
  for (const name of ['Low?', 'Add a meal', 'Past meals', 'Settings'])
    expect(await button(page, name).count()).toBe(1)
  // The Home Screen line, shown in a browser tab, has a button of its own.
  await button(page, 'Close').click()
  expect(await page.getByRole('button').count()).toBe(4)
})

test('home shows at most three usual meals, most saved first', async () => {
  const { page } = await open([
    meal({ name: 'Plain rice', carbs: 45 }),
    meal({ carbs: 20 }),
    soup,
    soup,
    meal({ name: 'Oat porridge', date: '2026-02-27' }),
    meal({ name: 'Oat porridge', date: '2026-02-27' }),
    meal({ name: 'Oat porridge', date: '2026-02-26' }),
  ])
  await heading(page, 'Usual meals')
  const texts = await cards(page).allInnerTexts()
  expect(texts).toHaveLength(3)
  expect(texts[0]).toContain('Oat porridge')
  expect(texts[0]).toContain('about 30 g carbs')
  expect(texts[1]).toContain('Lentil soup')
  expect(texts[2]).toContain('Plain rice')
  for (const name of ['Add a meal', 'Past meals', 'Settings'])
    expect(await button(page, name).count()).toBe(1)
})

test('"Past meals" opens its list and "Settings" "Coming next", both with "Back" to home', async () => {
  const { page } = await open()
  await tap(page, 'Past meals')
  await heading(page, 'Past meals')
  await see(page, 'No meals yet')
  await tap(page, 'Back')
  await button(page, 'Add a meal').waitFor()

  await tap(page, 'Settings')
  await see(page, 'Coming next')
  await tap(page, 'Back')
  await button(page, 'Add a meal').waitFor()
})

test('the add screen has a focused number box, and "Next" waits for a number', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await heading(page, 'Add a meal')
  const box = field(page, 'Carbs (g)')
  expect(await box.evaluate((el) => el === document.activeElement)).toBe(true)
  expect(await button(page, 'Next').isDisabled()).toBe(true)

  expect(await button(page, 'Find a dish').isEnabled()).toBe(true)
  expect(await page.locator('body').innerText()).not.toMatch(/coming next/i)
  expect(await page.getByRole('link').count()).toBe(0)
  expect(await page.locator('body').innerText()).not.toMatch(/low\? list|sugar reading/i)

  await box.fill('5')
  expect(await button(page, 'Next').isEnabled()).toBe(true)
  await box.fill('')
  expect(await button(page, 'Next').isDisabled()).toBe(true)

  await tap(page, 'Back')
  await heading(page, 'Usual meals')
  expect(await stored(page)).toEqual([])
})

test('three taps and the digits save a meal, with unknown calories kept unknown', async () => {
  const { page } = await open()
  await add(page, '30')
  await see(page, '30 g carbs')
  expect(await field(page, 'Name').inputValue()).toBe('')
  expect(await field(page, 'Food notes').inputValue()).toBe('')
  expect(await field(page, 'Date').inputValue()).toBe(TODAY)
  await button(page, 'Back').waitFor()
  expect(await stored(page)).toEqual([])

  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([meal({})])
  expect(await cards(page).innerText()).toContain('Unnamed meal')
  expect(await cards(page).innerText()).toContain('about 30 g carbs')
})

test('a typed 0 saves, newest first', async () => {
  const { page } = await open([soup])
  await add(page, '0')
  await field(page, 'Name').fill('Black tea')
  await field(page, 'Food notes').fill('no sugar')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([meal({ name: 'Black tea', carbs: 0, note: 'no sugar' }), soup])
})

test('two taps repeat a meal, showing its carbs, last date and note first', async () => {
  const { page } = await open([soup])
  await cards(page).click()
  await see(page, '42 g carbs')
  await see(page, 'Last saved 2026-03-01')
  expect(await field(page, 'Name').inputValue()).toBe('Lentil soup')
  expect(await field(page, 'Food notes').inputValue()).toBe('with lemon')
  expect(await field(page, 'Date').inputValue()).toBe(TODAY)
  expect(await stored(page)).toEqual([soup])

  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([{ ...soup, date: TODAY }, soup])
})

test('an unknown number shows as "not known" and is never turned into 0', async () => {
  const { page } = await open([meal({ name: 'Mystery stew', carbs: null })])
  const card = await cards(page).innerText()
  expect(card).toContain('not known')
  expect(card).not.toMatch(/\b0 g/)

  await cards(page).click()
  await see(page, 'not known')
  expect(await page.locator('body').innerText()).not.toMatch(/\b0 g/)
  await tap(page, 'Save')
  await saved(page)
  expect((await stored(page))[0]).toMatchObject({ carbs: null, calories: null })
})

test('a failed save says "Not saved" and keeps what she typed', async () => {
  const { page } = await open([soup])
  await add(page, '15')
  await field(page, 'Name').fill('Toast')
  await field(page, 'Food notes').fill('with jam')
  await fillStorage(page)
  await tap(page, 'Save')

  await see(page, 'Not saved')
  await see(page, '15 g carbs')
  expect(await field(page, 'Name').inputValue()).toBe('Toast')
  expect(await field(page, 'Food notes').inputValue()).toBe('with jam')
  expect(await field(page, 'Date').inputValue()).toBe(TODAY)
  expect(await stored(page)).toEqual([soup])
})

test('a found dish opens the Save screen filled in, and its repeat keeps the calories', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await heading(page, 'Find a dish')
  await tap(page, 'Back')
  await heading(page, 'Add a meal')

  await tap(page, 'Find a dish')
  await choose(page, 'Sample dal')
  await tap(page, 'More')
  await tap(page, 'Next')
  await heading(page, 'Save this meal')
  expect(await values(page, ...DISH_BOXES)).toEqual([
    '23',
    'Sample dal',
    '1.5 × small bowl, Estimate',
    '180',
    TODAY,
  ])
  expect(await stored(page)).toEqual([])

  await tap(page, 'Back')
  await heading(page, 'Find a dish')
  await choose(page, 'Sample dal')
  await tap(page, 'big bowl')
  await tap(page, 'Next')
  await field(page, 'Name').fill('Dal at home')
  await tap(page, 'Save')
  await saved(page)
  const dal = meal({ name: 'Dal at home', carbs: 25, calories: 200, note: '1 × big bowl, Estimate' })
  expect(await stored(page)).toEqual([dal])
  expect(await cards(page).innerText()).not.toMatch(/200|kcal|calories/i)

  await cards(page).click()
  await see(page, '25 g carbs')
  expect(await field(page, 'Carbs (g)').count()).toBe(0)
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('200')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([dal, dal])
})

test("changing a dish's carbs empties the filled-in calories, never ones she typed", async () => {
  const { page } = await open()
  await find(page, 'Sample dal')
  await tap(page, 'Next')
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('120')

  await field(page, 'Carbs (g)').fill('')
  await tap(page, 'Save')
  await heading(page, 'Save this meal')
  expect(await stored(page)).toEqual([])

  await field(page, 'Carbs (g)').fill('20')
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('')
  await tap(page, 'Save')
  await saved(page)
  expect((await stored(page))[0]).toMatchObject({ carbs: 20, calories: null })

  await find(page, 'Sample dal')
  await tap(page, 'Next')
  await field(page, 'Calories (kcal)').fill('150')
  await field(page, 'Carbs (g)').fill('18')
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('150')
  await tap(page, 'Save')
  await saved(page)
  expect((await stored(page))[0]).toMatchObject({ carbs: 18, calories: 150 })
})

test('a typed 0 in the calories box saves as 0 and repeats as 0', async () => {
  const { page } = await open()
  await add(page, '30')
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('')
  await field(page, 'Calories (kcal)').fill('0')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toEqual([meal({ calories: 0 })])

  await cards(page).click()
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('0')
})

test('a dish with no known carbs says "not known" and takes her own number', async () => {
  const { page } = await open()
  await find(page, 'Sample halwa')
  await see(page, 'not known')
  expect(await page.locator('body').innerText()).not.toMatch(/\b0 g/)
  expect(await button(page, 'Next').count()).toBe(0)

  await tap(page, 'Type the carbs yourself')
  await field(page, 'Carbs in grams').fill('12')
  await tap(page, 'Next')
  expect(await values(page, ...DISH_BOXES)).toEqual(['12', 'Sample halwa', 'Carbs typed in', '', TODAY])
})

test('a failed dish save says "Not saved" and keeps everything she entered', async () => {
  const { page } = await open()
  await find(page, 'Sample dal')
  await tap(page, 'Next')
  const entered = ['19', 'Toast', 'with jam', '77', '2026-03-02']
  for (const [i, label] of DISH_BOXES.entries()) await field(page, label).fill(entered[i])
  await fillStorage(page)
  await tap(page, 'Save')

  await see(page, 'Not saved')
  expect(await values(page, ...DISH_BOXES)).toEqual(entered)
  expect(await stored(page)).toEqual([])
})

test('a meal saved with no calories entry loads and repeats as not known', async () => {
  const old = { name: 'Old soup', carbs: 12, note: '', date: TODAY }
  const { page } = await open([old])
  await cards(page).click()
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('')
  await tap(page, 'Save')
  await saved(page)
  expect(await stored(page)).toStrictEqual([{ ...old, calories: null }, old])
})

test('with the internet cut, a dish can be found and saved, and survives a reload', async () => {
  const { server, context, page } = await open()
  await workerReady(page)
  await server.stop()
  await context.setOffline(true)
  await page.reload()

  await find(page, 'Sample dal')
  await tap(page, 'Next')
  await tap(page, 'Save')
  await saved(page)
  await page.reload()

  expect(await cards(page).innerText()).toContain('Sample dal')
  expect((await stored(page))[0]).toMatchObject({ carbs: 15, calories: 120 })
})

test('with the internet cut, a saved meal is still there after a reload', async () => {
  const { server, context, page } = await open()
  await add(page, '42')
  await field(page, 'Name').fill('Lentil soup')
  await tap(page, 'Save')
  await saved(page)
  await workerReady(page)

  await server.stop()
  await context.setOffline(true)
  await page.reload()

  const card = await cards(page).innerText()
  expect(card).toContain('Lentil soup')
  expect(card).toContain('about 42 g carbs')
})

test('a new app version never replaces the open one by itself', async () => {
  const copy = join(temp, 'next')
  await cp(dist, copy, { recursive: true })
  const { page } = await open(undefined, copy)
  await workerReady(page)
  await page.reload()
  await add(page, '42')
  await field(page, 'Name').fill('Lentil soup')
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
  expect(await field(page, 'Name').inputValue()).toBe('Lentil soup')
})

// Brightness from 0 (black) to 1 (white) of an element's text and of what is behind it.
const shades = (locator) =>
  locator.evaluate((element) => {
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const read = (color) => {
      paint.clearRect(0, 0, 1, 1)
      paint.fillStyle = color
      paint.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data
      return { light: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, a }
    }
    let behind = element
    while (behind && read(getComputedStyle(behind).backgroundColor).a === 0) behind = behind.parentElement
    return {
      text: read(getComputedStyle(element).color).light,
      back: behind ? read(getComputedStyle(behind).backgroundColor).light : 1,
    }
  })

test('screens are dark with light text, the boxes too', async () => {
  const { page } = await open([soup])
  const dark = async (locator) => {
    const { text, back } = await shades(locator)
    expect(back).toBeLessThan(0.3)
    expect(text).toBeGreaterThan(0.6)
  }
  await dark(page.locator('body'))
  await tap(page, 'Add a meal')
  await dark(field(page, 'Carbs (g)'))
  await tap(page, 'Back')
  await cards(page).click()
  for (const label of ['Name', 'Food notes', 'Calories (kcal)', 'Date']) await dark(field(page, label))
  await tap(page, 'Back')
  await find(page, 'Sample dal')
  await dark(button(page, 'big bowl'))
  await tap(page, 'Next')
  await dark(field(page, 'Carbs (g)'))
  await tap(page, 'Back')
  await dark(field(page, 'Dish name'))
})

const past = (page) => page.getByRole('list', { name: 'Past meals' }).getByRole('button')
const status = (page, text) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe(text)

// From home to the change screen of the nth meal in the list.
async function change(page, nth = 0) {
  await tap(page, 'Past meals')
  await past(page).nth(nth).click()
  await heading(page, 'Change this meal')
}

// As an earlier version saved it: no calories entry.
const old = { name: 'Old soup', carbs: 12, note: '', date: '2026-03-01' }

test('"Past meals" lists every meal, newest first, with name, carbs and date', async () => {
  const { page } = await open([
    old,
    meal({ name: 'Mystery stew', carbs: null }),
    meal({ carbs: 0, date: '2026-03-09' }),
    meal({ name: 'Toast' }),
    meal({ name: 'Plain rice', carbs: 45, date: '2025-12-31' }),
  ])
  await tap(page, 'Past meals')
  await heading(page, 'Past meals')
  await past(page).first().waitFor()
  const texts = await past(page).allInnerTexts()
  const wanted = [
    ['Mystery stew', 'carbs not known', TODAY],
    ['Toast', 'about 30 g carbs', TODAY],
    ['Unnamed meal', 'about 0 g carbs', '2026-03-09'],
    ['Old soup', 'about 12 g carbs', '2026-03-01'],
    ['Plain rice', 'about 45 g carbs', '2025-12-31'],
  ]
  expect(texts).toHaveLength(wanted.length)
  for (const [i, parts] of wanted.entries()) for (const part of parts) expect(texts[i]).toContain(part)
  expect(texts[0]).not.toMatch(/\b0 g/)
})

test('a fix changes only that entry, in place, and an emptied carbs box does not save', async () => {
  const toast = meal({ name: 'Toast', date: '2026-03-02' })
  const stew = meal({ name: 'Mystery stew', carbs: null, date: '2026-02-01' })
  const lentil = { ...soup, calories: 200 }
  const { page } = await open([toast, lentil, stew])
  await change(page, 1)
  expect(await values(page, ...DISH_BOXES)).toEqual(['42', 'Lentil soup', 'with lemon', '200', '2026-03-01'])

  await field(page, 'Carbs (g)').fill('')
  await tap(page, 'Save')
  await heading(page, 'Change this meal')
  expect(await stored(page)).toEqual([toast, lentil, stew])

  const entered = ['35', 'Red soup', 'no lemon', '', '2026-03-05']
  for (const [i, label] of DISH_BOXES.entries()) await field(page, label).fill(entered[i])
  await tap(page, 'Save')
  await heading(page, 'Past meals')
  await status(page, 'Saved')
  const fixed = meal({ name: 'Red soup', carbs: 35, note: 'no lemon', date: '2026-03-05' })
  expect(await stored(page)).toEqual([toast, fixed, stew])

  await past(page).first().click()
  await field(page, 'Date').fill('')
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect(await stored(page)).toEqual([toast, fixed, stew])

  // Carbs that were never known may stay empty.
  await past(page).nth(2).click()
  expect(await field(page, 'Carbs (g)').inputValue()).toBe('')
  await field(page, 'Name').fill('Stew')
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect(await stored(page)).toEqual([toast, fixed, { ...stew, name: 'Stew' }])
})

test('after a carbs fix, home shows one card and the repeat uses the fixed entry', async () => {
  const newer = { ...soup, calories: 200 }
  const older = { ...newer, date: '2026-02-28' }
  const { page } = await open([newer, older])
  await change(page)
  await field(page, 'Carbs (g)').fill('35')
  expect(await field(page, 'Calories (kcal)').inputValue()).toBe('200')
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect(await stored(page)).toEqual([{ ...newer, carbs: 35, was: [42] }, older])

  await tap(page, 'Back')
  expect(await cards(page).count()).toBe(1)
  expect(await cards(page).innerText()).toContain('about 35 g carbs')
  await cards(page).click()
  await see(page, '35 g carbs')
  await tap(page, 'Save')
  await saved(page)
  const after = await stored(page)
  expect(after).toHaveLength(3)
  expect(after[0]).toMatchObject({ name: 'Lentil soup', carbs: 35, calories: 200, date: TODAY })
  expect(after[2]).toEqual(older)
  expect(await cards(page).count()).toBe(1)
})

test('"Delete" then "Undo" brings the identical record back to the same place', async () => {
  const list = [meal({ name: 'Toast' }), old, meal({ name: 'Plain rice', date: '2026-02-01' })]
  const { page } = await open(list)
  await change(page, 1)
  await tap(page, 'Delete')
  await heading(page, 'Past meals')
  await status(page, 'Deleted')
  expect(await past(page).count()).toBe(2)
  expect(await stored(page)).toStrictEqual([list[0], list[2]])

  await page.waitForTimeout(600) // a quicker tap on the same spot counts as a double tap
  await tap(page, 'Undo')
  await expect.poll(() => past(page).count()).toBe(3)
  expect(await stored(page)).toStrictEqual(list)
  expect(await button(page, 'Undo').count()).toBe(0)

  await past(page).nth(1).click()
  await tap(page, 'Delete')
  await button(page, 'Undo').waitFor()
  await tap(page, 'Back')
  await tap(page, 'Past meals')
  await heading(page, 'Past meals')
  expect(await button(page, 'Undo').count()).toBe(0)
})

test('two identical meals are fixed and deleted separately', async () => {
  const toast = meal({ name: 'Toast', date: '2026-02-01' })
  const { page } = await open([soup, toast, soup])
  await change(page, 1)
  await field(page, 'Food notes').fill('with mint')
  await tap(page, 'Save')
  await status(page, 'Saved')
  const minted = { ...soup, note: 'with mint' }
  expect(await stored(page)).toEqual([soup, toast, minted])

  await past(page).nth(1).click()
  await field(page, 'Food notes').fill('with lemon')
  await tap(page, 'Save')
  await status(page, 'Saved')
  await past(page).nth(1).click()
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  expect(await stored(page)).toEqual([soup, toast])
  await tap(page, 'Undo')
  await expect.poll(() => stored(page)).toEqual([soup, toast, soup])
})

test('a fix, delete or undo the phone cannot store says "Not saved" and changes nothing', async () => {
  const { page } = await open([soup])
  await change(page)
  const entered = ['19', 'Toast', 'with jam', '77', '2026-03-02']
  for (const [i, label] of DISH_BOXES.entries()) await field(page, label).fill(entered[i])
  await fillStorage(page)
  for (const name of ['Save', 'Delete']) {
    await tap(page, name)
    await status(page, 'Not saved')
    expect(await values(page, ...DISH_BOXES)).toEqual(entered)
    expect(await stored(page)).toEqual([soup])
  }

  // A reload lets storage work again, for the delete that the undo follows.
  await page.reload()
  await change(page)
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  await fillStorage(page)
  await tap(page, 'Undo')
  await status(page, 'Not saved')
  expect(await button(page, 'Undo').count()).toBe(1)
  expect(await stored(page)).toEqual([])
})

test('with the internet cut, a fix and a delete survive a reload', async () => {
  const toast = meal({ name: 'Toast' })
  const { server, context, page } = await open([toast, old])
  await workerReady(page)
  await server.stop()
  await context.setOffline(true)
  await page.reload()

  await change(page)
  await field(page, 'Name').fill('Jam toast')
  await tap(page, 'Save')
  await status(page, 'Saved')
  await past(page).nth(1).click()
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  await page.reload()

  await tap(page, 'Past meals')
  expect(await past(page).count()).toBe(1)
  expect(await past(page).innerText()).toContain('Jam toast')
  expect(await stored(page)).toEqual([{ ...toast, name: 'Jam toast' }])
})

test('changing carbs drops the source tag from Food notes, also from a note she edited', async () => {
  const tagged = ['Label', 'Estimate'].map((tag, i) =>
    meal({ name: `Sample ${tag}`, note: `1 × cup, ${tag}`, date: `2026-03-0${2 - i}` }),
  )
  const { page } = await open(tagged)
  await find(page, 'Sample dal')
  await tap(page, 'Next')
  await field(page, 'Carbs (g)').fill('20')
  expect(await field(page, 'Food notes').inputValue()).toBe('1 × small bowl')
  await tap(page, 'Save')
  await saved(page)
  expect((await stored(page))[0]).toMatchObject({ carbs: 20, note: '1 × small bowl' })

  await find(page, 'Sample dal')
  await tap(page, 'Next')
  await field(page, 'Food notes').fill('my bowl, Estimate')
  await field(page, 'Carbs (g)').fill('22')
  expect(await field(page, 'Food notes').inputValue()).toBe('my bowl')
  await tap(page, 'Back')
  await tap(page, 'Back')
  await tap(page, 'Back')

  // The dish saved above is newest, so the two seeded meals follow it.
  await change(page, 1)
  await field(page, 'Carbs (g)').fill('31')
  expect(await field(page, 'Food notes').inputValue()).toBe('1 × cup')
  await tap(page, 'Back')
  await past(page).nth(2).click()
  await field(page, 'Food notes').fill('2 × cup, Estimate')
  await field(page, 'Carbs (g)').fill('31')
  expect(await field(page, 'Food notes').inputValue()).toBe('2 × cup')
})

test('the past meals and change screens are dark with light text', async () => {
  const { page } = await open([soup])
  const dark = async (locator) => {
    const { text, back } = await shades(locator)
    expect(back).toBeLessThan(0.3)
    expect(text).toBeGreaterThan(0.6)
  }
  await tap(page, 'Past meals')
  await dark(past(page))
  await past(page).click()
  for (const label of DISH_BOXES) await dark(field(page, label))
  await dark(button(page, 'Delete'))
})

// Her everyday path: look a dish up, say how much of it she had, save it, and see it on home.
test('a searched dish, two big bowls, is saved and shows on home with twice the carbs', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('dal')
  await page.getByRole('button', { name: /Sample dal/ }).click()
  await tap(page, 'big bowl') // made up: 25 g of carbs a bowl
  await tap(page, 'More') // 1½ bowls
  await tap(page, 'More') // 2 bowls
  await tap(page, 'Next')
  await tap(page, 'Save')
  await saved(page)
  await heading(page, 'Usual meals')
  const card = await cards(page).innerText()
  expect(card).toContain('Sample dal')
  expect(card).toContain('about 50 g carbs')
})
