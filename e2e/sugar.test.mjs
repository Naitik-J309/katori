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
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }

vi.setConfig({ testTimeout: 40_000 })

let temp
let browser
let server
let url

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'katori-e2e-'))
  const dist = join(temp, 'dist')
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
  server?.close()
  server?.closeAllConnections()
  if (temp) await rm(temp, { recursive: true, force: true })
})

// The sugar reading after a meal (the number before a test is its pass check).
// Made-up meals and readings only.
const NOW = new Date('2026-03-10T12:00:00Z')
const TODAY = '2026-03-11'

// A fresh browser profile. `store` holds localStorage keys: a string is stored as it is, else as JSON.
async function open(meals, store = {}, size) {
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati', viewport: size })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  for (const [key, value] of Object.entries({ 'katori.meals': meals, ...store })) {
    if (value === undefined) continue
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    await page.evaluate(([key, text]) => localStorage.setItem(key, text), [key, text])
  }
  await page.reload()
  return { page, errors }
}

const meal = (over) => ({ name: 'Toast', carbs: 30, calories: null, note: '', date: TODAY, ...over })
const reading = (over) => ({ value: '5.6', unit: 'mmol/L', time: '14:30', ...over })
const MMOL = { 'katori.sugarUnit': 'mmol/L' }

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const box = (page, unit = 'mmol/L') => field(page, `Sugar reading (${unit})`)
const anyBox = (page) => page.getByLabel(/^Sugar reading \(/)
const time = (page) => field(page, 'Time of reading')
const cards = (page) => page.getByRole('list', { name: 'Usual meals' }).getByRole('button')
const past = (page) => page.getByRole('list', { name: 'Past meals' }).getByRole('button')
const raw = (page, key) => page.evaluate((key) => localStorage.getItem(key), key)
const stored = async (page) => hers(JSON.parse(await raw(page, 'katori.meals')))
const status = (page, text) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe(text)
const line = async (page, nth = 0) => {
  await past(page).nth(nth).waitFor()
  return past(page).nth(nth).innerText()
}

async function change(page, nth = 0) {
  if ((await button(page, 'Past meals').count()) > 0) await tap(page, 'Past meals')
  await past(page).nth(nth).click()
}

async function save(page) {
  await tap(page, 'Save')
  await status(page, 'Saved')
}

test('1: no sugar boxes on a new meal, a repeat or a found dish', async () => {
  const { page } = await open([meal({ sugar: reading() })], MMOL)
  const none = async () => {
    await button(page, 'Save').waitFor()
    expect(await anyBox(page).count()).toBe(0)
    expect(await time(page).count()).toBe(0)
    expect(await button(page, 'mmol/L').count()).toBe(0)
    expect(await page.getByText(/sugar/i).count()).toBe(0)
  }
  await cards(page).click()
  await none()
  await tap(page, 'Back')
  await tap(page, 'Add a meal')
  await page.keyboard.type('15')
  await tap(page, 'Next')
  await none()
  await tap(page, 'Back')
  await tap(page, 'Back')
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Sample dal')
  await page.getByRole('button', { name: /Sample dal/ }).click()
  await tap(page, 'Next')
  await none()
})

test('2, 3: a repeat copies no reading, and Home shows none', async () => {
  const { page } = await open([meal({ sugar: reading() })], MMOL)
  await cards(page).waitFor()
  expect(await page.locator('main').innerText()).not.toMatch(/sugar|mmol|5\.6/i)
  await cards(page).click()
  await save(page)
  const [repeat, first] = await stored(page)
  expect(repeat).not.toHaveProperty('sugar')
  expect(first.sugar).toEqual(reading())
  expect(await page.locator('main').innerText()).not.toMatch(/sugar|mmol|5\.6/i)
})

test('4, 5, 6: she picks the unit once, and it stands beside the number', async () => {
  const { page, errors } = await open([meal(), meal({ name: 'Rice' })])
  await change(page)
  await button(page, 'mmol/L').waitFor()
  await button(page, 'mg/dL').waitFor()
  expect(await anyBox(page).count()).toBe(0)
  await tap(page, 'mg/dL')
  expect(await button(page, 'mmol/L').count()).toBe(0)
  await box(page, 'mg/dL').fill('110')
  expect(await box(page, 'mg/dL').locator('..').innerText()).toBe('mg/dL')
  const number = await box(page, 'mg/dL').boundingBox()
  const unit = await box(page, 'mg/dL').locator('..').getByText('mg/dL').boundingBox()
  expect(unit.x).toBeGreaterThanOrEqual(number.x + number.width)
  expect(unit.y).toBeLessThan(number.y + number.height)
  await save(page)
  expect(await line(page)).toContain('Sugar 110 mg/dL')
  await page.reload()
  await change(page, 1)
  await box(page, 'mg/dL').waitFor()
  expect(await button(page, 'mmol/L').count()).toBe(0)
  expect(errors).toEqual([])
})

test('7: Change unit picks again and leaves the typed number alone', async () => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  await box(page).fill('5.60')
  await tap(page, 'Change unit')
  await tap(page, 'mg/dL')
  expect(await box(page, 'mg/dL').inputValue()).toBe('5.60')
  expect((await stored(page))[0]).not.toHaveProperty('sugar')
  await save(page)
  expect((await stored(page))[0].sugar).toEqual(reading({ value: '5.60', unit: 'mg/dL', time: '' }))
})

test('8: a saved reading keeps its own unit, and only removing it frees the choice', async () => {
  const meals = [meal({ sugar: reading() })]
  const { page } = await open(meals, { 'katori.sugarUnit': 'mg/dL' })
  await tap(page, 'Past meals')
  expect(await line(page)).toContain('Sugar 5.6 mmol/L at 14:30')
  await past(page).click()
  expect(await box(page).inputValue()).toBe('5.6')
  expect(await button(page, 'Change unit').count()).toBe(0)
  await box(page).fill('6.2')
  await save(page)
  expect((await stored(page))[0].sugar).toEqual(reading({ value: '6.2' }))
  await change(page)
  await box(page).fill('')
  await save(page)
  await change(page)
  await box(page, 'mg/dL').waitFor()
  await button(page, 'Change unit').waitFor()
})

test('9, 10, 11: add, change and remove one reading, also after a reload', async () => {
  const { page, errors } = await open([meal()], MMOL)
  await change(page)
  await box(page).fill('5.6')
  await time(page).fill('14:30')
  await save(page)
  expect(await line(page)).toContain('Sugar 5.6 mmol/L at 14:30')
  await page.reload()
  await tap(page, 'Past meals')
  expect(await line(page)).toContain('Sugar 5.6 mmol/L at 14:30')
  await past(page).click()
  expect(await box(page).inputValue()).toBe('5.6')
  expect(await time(page).inputValue()).toBe('14:30')

  await box(page).fill('7.1')
  await time(page).fill('15:05')
  await save(page)
  expect(await line(page)).toContain('Sugar 7.1 mmol/L at 15:05')
  expect((await stored(page))[0].sugar).toEqual(reading({ value: '7.1', time: '15:05' }))

  await change(page)
  await box(page).fill('')
  await save(page)
  expect(await line(page)).not.toMatch(/sugar/i)
  await page.reload()
  expect((await stored(page))[0]).toEqual(meal())
  expect(errors).toEqual([])
})

const NO_NUMBER = 'Type the sugar number, or clear the time.'

test.each(['', '   '])(
  '12: a time with a box holding "%s" is never dropped behind "Saved"',
  async (typed) => {
    const { page } = await open([meal()], MMOL)
    await change(page)
    await field(page, 'Name').fill('Jam toast')
    await box(page).fill(typed)
    await time(page).fill('14:30')
    await tap(page, 'Save')
    await status(page, NO_NUMBER)
    // Nothing is stored, and what she typed is still there.
    expect((await stored(page))[0]).toEqual(meal())
    expect(await field(page, 'Name').inputValue()).toBe('Jam toast')
    expect(await box(page).inputValue()).toBe(typed)
    expect(await time(page).inputValue()).toBe('14:30')
    // With the number it saves both.
    await box(page).fill('5.6')
    await save(page)
    expect((await stored(page))[0].sugar).toEqual(reading())
  },
)

test('12: with the time cleared, it saves the meal with no reading', async () => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  await time(page).fill('14:30')
  await tap(page, 'Save')
  await status(page, NO_NUMBER)
  await time(page).fill('')
  await save(page)
  expect((await stored(page))[0]).toEqual(meal())
})

test.each([
  ['a changed time asks for the number', '15:05', NO_NUMBER, reading()],
  ['the saved time alone goes with its number', '14:30', 'Saved', undefined],
])('12: over a saved reading with the number removed, %s', async (_, typed, said, sugar) => {
  const { page } = await open([meal({ sugar: reading() })], MMOL)
  await change(page)
  await box(page).fill('')
  await time(page).fill(typed)
  await tap(page, 'Save')
  await status(page, said)
  expect((await stored(page))[0].sugar).toEqual(sugar)
})

test('13: with no time it says so, and none is filled in for her', async () => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  expect(await time(page).inputValue()).toBe('')
  await box(page).fill('5.6')
  expect(await time(page).inputValue()).toBe('')
  await save(page)
  expect(await line(page)).toContain('Sugar 5.6 mmol/L, time not known')
  expect((await stored(page))[0].sugar).toEqual(reading({ time: '' }))
})

test.each([
  ['5.60', '5.60'],
  ['05', '05'],
  ['5,6', '5,6'],
  ['110', '110'],
  [' 6.0 ', '6.0'],
  ['about 6', 'about 6'],
])('14, 16: "%s" is kept as typed', async (typed, kept) => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  await box(page).fill(typed)
  await save(page)
  expect((await stored(page))[0].sugar.value).toBe(kept)
  await page.reload()
  await tap(page, 'Past meals')
  expect(await line(page)).toContain(`Sugar ${kept} mmol/L`)
  await past(page).click()
  expect(await box(page).inputValue()).toBe(kept)
})

test.each([
  ['with no unit ever picked', {}],
  ['with the boxes left alone', MMOL],
])('15: a meal saves as before %s', async (_, store) => {
  const { page } = await open([meal()], store)
  await change(page)
  await field(page, 'Carbs (g)').fill('31')
  await save(page)
  expect((await stored(page))[0]).toEqual(meal({ carbs: 31, was: [30] }))
})

const UNFINISHED = 'Saved. The time was not finished.'

async function halfTime(page) {
  await time(page).focus()
  await page.keyboard.type('02')
  expect(await time(page).evaluate((input) => input.validity.badInput)).toBe(true)
}

test.each([['a new number', '5.6', reading({ time: '' }), UNFINISHED]])(
  '16: a half-typed time never stops Save (%s)',
  async (_, typed, sugar, said) => {
    const { page } = await open([meal()], MMOL)
    await change(page)
    await box(page).fill(typed)
    await halfTime(page)
    await field(page, 'Name').fill('Jam toast')
    await tap(page, 'Save')
    await status(page, said)
    const [kept] = await stored(page)
    expect(kept.name).toBe('Jam toast')
    expect(kept.sugar).toEqual(sugar)
  },
)

test('16: a half-typed time with no number is not dropped either', async () => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  await halfTime(page)
  await tap(page, 'Save')
  await status(page, NO_NUMBER)
  expect((await stored(page))[0]).toEqual(meal())
  expect(await time(page).evaluate((input) => input.validity.badInput)).toBe(true)
})

test.each([
  ['the same number keeps its time', '5.6', '14:30'],
  ['a new number gets none', '7.1', ''],
])('16: over a saved time, %s', async (_, typed, kept) => {
  const { page } = await open([meal({ sugar: reading() })], MMOL)
  await change(page)
  await box(page).fill(typed)
  await time(page).fill('')
  await halfTime(page)
  await tap(page, 'Save')
  await status(page, UNFINISHED)
  expect((await stored(page))[0].sugar).toEqual(reading({ value: typed, time: kept }))
})

test('17: the reading stays through a change of the meal, and through Delete and Undo', async () => {
  const { page } = await open([meal({ sugar: reading() })], MMOL)
  await change(page)
  await field(page, 'Name').fill('Jam toast')
  await field(page, 'Carbs (g)').fill('40')
  await field(page, 'Date').fill('2026-03-09')
  await save(page)
  expect((await stored(page))[0].sugar).toEqual(reading())
  await change(page)
  await tap(page, 'Delete')
  await tap(page, 'Undo')
  await past(page).waitFor()
  expect((await stored(page))[0].sugar).toEqual(reading())
  expect(await line(page)).toContain('Sugar 5.6 mmol/L at 14:30')
})

test('18: a save the phone refuses says so and keeps what she typed', async () => {
  const { page } = await open([meal()], MMOL)
  await change(page)
  await box(page).fill('5.6')
  const before = await raw(page, 'katori.meals')
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('full')
    }
  })
  await tap(page, 'Save')
  await status(page, 'Not saved')
  expect(await box(page).inputValue()).toBe('5.6')
  expect(await raw(page, 'katori.meals')).toBe(before)
})

test('19: a meal saved before this shows, changes and deletes as before', async () => {
  const { page, errors } = await open([meal(), meal({ name: 'Rice', carbs: null })])
  await tap(page, 'Past meals')
  expect(await line(page, 0)).toMatch(/Toast/)
  expect(await line(page, 1)).not.toMatch(/sugar/i)
  await past(page).nth(1).click()
  await field(page, 'Name').fill('Brown rice')
  await save(page)
  await change(page)
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  expect(await stored(page)).toEqual([meal({ name: 'Brown rice', carbs: null })])
  expect(errors).toEqual([])
})

test.each([
  null,
  '5.6',
  { value: 5.6, unit: 'mmol/L', time: '' },
  { value: '5.6', unit: 'grams', time: '' },
  { value: '5.6', unit: 'mmol/L' },
])('20: a damaged reading %j blocks nothing and is not written over', async (sugar) => {
  const { page, errors } = await open([meal({ sugar })], MMOL)
  await tap(page, 'Past meals')
  expect(await line(page)).toContain("Sugar reading can't be read")
  await past(page).click()
  expect(await box(page).inputValue()).toBe('')
  await field(page, 'Name').fill('Jam toast')
  await save(page)
  expect((await stored(page))[0]).toEqual(meal({ name: 'Jam toast', sugar }))
  await change(page)
  await box(page).fill('6.1')
  await save(page)
  expect((await stored(page))[0].sugar).toEqual(reading({ value: '6.1', time: '' }))
  expect(errors).toEqual([])
})

test('21: a damaged unit choice asks her again', async () => {
  const { page } = await open([meal()], { 'katori.sugarUnit': 'grams' })
  await change(page)
  await button(page, 'mmol/L').waitFor()
  expect(await anyBox(page).count()).toBe(0)
})

test('22, 23: it only records, and every number looks the same', async () => {
  const meals = [
    meal({ sugar: reading({ value: '0.1' }) }),
    meal({ name: 'Rice', sugar: reading({ value: '99' }) }),
  ]
  const { page } = await open(meals, MMOL)
  await tap(page, 'Past meals')
  await past(page).first().waitFor()
  const words = /\b(high|low|normal|target|range|dose|insulin|good|bad)\b/i
  expect(await page.locator('main').innerText()).not.toMatch(words)
  const look = (value) =>
    page.getByText(`Sugar ${value} mmol/L at 14:30`).evaluate((element) => {
      const { color, backgroundColor, fontWeight, fontSize } = getComputedStyle(element)
      return { color, backgroundColor, fontWeight, fontSize, classes: element.className }
    })
  expect(await look('0.1')).toEqual(await look('99'))
  await past(page).first().click()
  await box(page).waitFor()
  expect(await page.locator('main').innerText()).not.toMatch(words)
})

test('24: nothing scrolls sideways at 320 wide', async () => {
  const long = '9'.repeat(40)
  const meals = [meal({ sugar: reading({ value: long }) }), meal({ name: 'Rice' })]
  const { page } = await open(meals, MMOL, { width: 320, height: 568 })
  const width = () => page.evaluate(() => document.documentElement.scrollWidth)
  await tap(page, 'Past meals')
  await past(page).first().waitFor()
  expect(await width()).toBe(320)
  await past(page).first().click()
  await box(page).waitFor()
  expect(await width()).toBe(320)
  await tap(page, 'Back')
  await past(page).nth(1).click()
  // Sooner than this, a tap on the card's spot is a double tap's second tap and is dropped.
  await page.waitForTimeout(600)
  await tap(page, 'Change unit')
  await button(page, 'mg/dL').waitFor()
  expect(await width()).toBe(320)
})

test('17: a deleted meal brought back with Undo brings its reading back', async () => {
  const had = meal({ sugar: reading() })
  const { page } = await open([had], MMOL)
  await change(page)
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  expect(await stored(page)).toEqual([])
  // Past the half second in which a tap on Delete's spot is dropped.
  await page.waitForTimeout(600)
  await tap(page, 'Undo')
  await past(page).waitFor()
  expect(await stored(page)).toEqual([had])
  await page.reload()
  await tap(page, 'Past meals')
  expect(await line(page)).toContain('Sugar 5.6 mmol/L at 14:30')
  await change(page)
  expect(await box(page).inputValue()).toBe('5.6')
  expect(await time(page).inputValue()).toBe('14:30')
})
