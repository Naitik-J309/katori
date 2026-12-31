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

// Her local date is a day ahead of the UTC date at this moment.
const NOW = new Date('2026-03-10T12:00:00Z')
const TODAY = '2026-03-11'

// A fresh browser profile. A string is stored as it is, a list as JSON.
async function open(meals, foods) {
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  for (const [key, value] of Object.entries({ 'katori.meals': meals, 'katori.low': foods })) {
    if (value === undefined) continue
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    await page.evaluate(([key, text]) => localStorage.setItem(key, text), [key, text])
  }
  await page.reload()
  return { page, errors }
}

const meal = (over) => ({ name: 'Toast', carbs: 30, calories: null, note: '', date: TODAY, ...over })

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const cards = (page) => page.getByRole('list', { name: 'Usual meals' }).getByRole('button')
const past = (page) => page.getByRole('list', { name: 'Past meals' }).getByRole('button')
const see = (page, text) => page.getByText(text).first().waitFor()
const count = (page, text) => page.getByText(text).count()
const raw = (page, key) => page.evaluate((key) => localStorage.getItem(key), key)
const stored = async (page) => hers(JSON.parse(await raw(page, 'katori.meals')))
const status = (page, text) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe(text)

async function addMeal(page) {
  await tap(page, 'Add a meal')
  await page.keyboard.type('15')
  await tap(page, 'Next')
  await tap(page, 'Save')
}

async function addFood(page) {
  await tap(page, 'Add a food')
  await field(page, 'Name').fill('Sample sweet')
  await tap(page, 'Save')
}

const UNREAD = "Saved meals can't be read"
const UNREAD_FOODS = "Saved foods can't be read"
const NONE = 'No meals yet'
const NO_FOODS = 'You can add your own foods here.'

const list = (over) => JSON.stringify([meal(over)])

test.each([
  ['not JSON', '{bad'],
  ['null', 'null'],
  ['an object', '{}'],
  ['a null item', '[null]'],
  ['empty text', ''],
  ['a date that is not text', list({ date: 5 })],
  ['a name that is not text', list({ name: 1 })],
  ['a note that is not text', list({ note: null })],
])('4: damaged meals (%s) are said to be unreadable and are kept', async (_, damaged) => {
  const { page, errors } = await open(damaged)
  await see(page, UNREAD)
  expect(await count(page, NONE)).toBe(0)
  for (const name of ['Add a meal', 'Low?', 'Past meals']) expect(await button(page, name).count()).toBe(1)

  await tap(page, 'Past meals')
  await see(page, UNREAD)
  expect(await count(page, NONE)).toBe(0)
  await tap(page, 'Back')

  await addMeal(page)
  await status(page, 'Not saved')
  await page.reload()
  await see(page, UNREAD)
  expect(await raw(page, 'katori.meals')).toBe(damaged)
  expect(errors).toEqual([])
})

test.each([
  ['not JSON', '{bad'],
  ['null', 'null'],
  ['an object', '{}'],
  ['a null item', '[null]'],
  ['a name that is not text', '[{"name":1}]'],
  ['carbs that are an object', '[{"name":"Sample sweet","carbs":{},"note":""}]'],
])('4: damaged foods (%s) are said to be unreadable and are kept', async (_, damaged) => {
  const { page, errors } = await open(undefined, damaged)
  await tap(page, 'Low?')
  await see(page, UNREAD_FOODS)
  expect(await count(page, NO_FOODS)).toBe(0)
  await addFood(page)
  await status(page, 'Not saved')
  expect(await raw(page, 'katori.low')).toBe(damaged)
  expect(errors).toEqual([])
})

test('4: damaged meals and foods are never taken for an app that did not start', async () => {
  const { page, errors } = await open('{bad', '{bad')
  // Past the first look index.html takes for an empty page, 5 s after loading.
  await page.waitForTimeout(6000)
  await see(page, UNREAD)
  expect(await button(page, 'Start again').count()).toBe(0)
  await tap(page, 'Low?')
  await see(page, UNREAD_FOODS)
  expect(await button(page, 'Start again').count()).toBe(0)
  expect(errors).toEqual([])
})

test('4: damaged meals leave "Low?" working', async () => {
  const { page } = await open('{bad')
  await tap(page, 'Low?')
  await see(page, NO_FOODS)
  await addFood(page)
  await status(page, 'Saved')
})

test('4: damaged foods leave meals working', async () => {
  const { page } = await open(undefined, '{bad')
  await addMeal(page)
  await status(page, 'Saved')
  expect(await cards(page).count()).toBe(1)
})

test.each([
  ['nothing stored', undefined],
  ['an empty list', '[]'],
])('4: %s still says there is nothing yet', async (_, text) => {
  const { page } = await open(text, text)
  await see(page, NONE)
  expect(await count(page, "can't be read")).toBe(0)
  await tap(page, 'Past meals')
  await see(page, NONE)
  await tap(page, 'Back')
  await tap(page, 'Low?')
  await see(page, NO_FOODS)
  expect(await count(page, "can't be read")).toBe(0)
})

test('4: a good meal with no calories entry, and one with `was`, still load', async () => {
  const bare = { name: 'Old soup', carbs: 12, note: '', date: TODAY }
  const { page } = await open([bare, meal({ name: 'Red soup', carbs: 35, was: [null, 42] })])
  await cards(page).first().waitFor()
  expect(await cards(page).count()).toBe(2)
  await tap(page, 'Past meals')
  expect(await past(page).count()).toBe(2)
  expect(await count(page, "can't be read")).toBe(0)
})

// From home or the list, changes the carbs of the nth past meal and saves.
async function setCarbs(page, nth, carbs) {
  if (await button(page, 'Past meals').count()) await tap(page, 'Past meals')
  await past(page).nth(nth).click()
  await field(page, 'Carbs (g)').fill(String(carbs))
  await tap(page, 'Save')
  await status(page, 'Saved')
}

const thali = (carbs, day) => meal({ name: 'Thali', carbs, date: `2026-03-${day}` })
const toast = meal({ date: '2026-03-05' })
const usual = [thali(60, '10'), thali(90, '09'), thali(90, '08'), thali(90, '07'), toast, toast]

test.each([
  [60, 90, 0],
  [90, 60, 1],
])('3: %i changed to %i and back leaves home as it was', async (from, to, nth) => {
  const { page } = await open(usual)
  await cards(page).first().waitFor()
  const before = await cards(page).allInnerTexts()
  expect(before).toHaveLength(3)

  await setCarbs(page, nth, to)
  await setCarbs(page, nth, from)
  await tap(page, 'Back')
  expect(await cards(page).allInnerTexts()).toEqual(before)
  expect(await stored(page)).toEqual(usual)
})

test.each([
  ['90 > 70 > 90', 90, [70, 90], undefined],
  ['90 > 70 > 80 > 70', 90, [70, 80, 70], [90]],
  ['not known > 25', null, [25], [null]],
  ['42 > 35', 42, [35], [42]],
])('3: %s keeps only what it was before, as one card', async (_, from, steps, was) => {
  const { page } = await open([meal({ carbs: from }), meal({ carbs: from })])
  for (const carbs of steps) {
    await setCarbs(page, 0, carbs)
    expect((await stored(page))[0].was ?? []).not.toContain(carbs)
  }
  expect((await stored(page))[0].was).toEqual(was)
  await tap(page, 'Back')
  expect(await cards(page).count()).toBe(1)
})

// Opens Sample dal, types `note`, changes the carbs when given, and saves.
async function saveDal(note, carbs) {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Sample dal')
  await page.getByRole('button', { name: /Sample dal/ }).click()
  await tap(page, 'Next')
  await field(page, 'Food notes').fill(note)
  if (carbs) await field(page, 'Carbs (g)').fill(carbs)
  const box = await field(page, 'Food notes').inputValue()
  await tap(page, 'Save')
  await status(page, 'Saved')
  return { box, note: (await stored(page))[0].note }
}

test.each([
  ['1 × small bowl, Estimate, with ghee', '1 × small bowl, with ghee'],
  ['1 × small bowl, Estimate with ghee', '1 × small bowl with ghee'],
  ['ghee, 1 × small bowl, Estimate', 'ghee, 1 × small bowl'],
  ['1 × small bowl, Estimate ', '1 × small bowl'],
  ['my bowl, Estimate', 'my bowl'],
  ['Estimate', ''],
])('2: a dish noted "%s" loses the source word with new carbs', async (typed, wanted) => {
  const { box, note } = await saveDal(typed, '60')
  expect(box.trim()).toBe(wanted)
  expect(note).toBe(wanted)
})

test.each(['my blue bowl', 'Estimate twice'])('2: a dish noted "%s" keeps her words', async (typed) => {
  expect(await saveDal(typed, '60')).toEqual({ box: typed, note: typed })
})

test('2: with the carbs unchanged the note is saved as typed', async () => {
  const typed = '1 × small bowl, Estimate, with ghee'
  expect(await saveDal(typed)).toEqual({ box: typed, note: typed })
})

test('1: a saved note saying Measured stays as it is', async () => {
  const note = '1 × small bowl, Measured'
  const { page } = await open([meal({ note })])
  await tap(page, 'Past meals')
  await past(page).click()
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect((await stored(page))[0].note).toBe(note)
})

test.each([
  ['1 × cup, Label', '1 × cup, Label ', '1 × cup'],
  ['1 × cup, Label', '1 × cup, Label with milk', '1 × cup with milk'],
  ['1 × cup, Label', '1 × cup, Label, with milk', '1 × cup, with milk'],
  ['1 × small bowl, Measured, with ghee', null, '1 × small bowl, with ghee'],
  ['with lemon', null, 'with lemon'],
  ['jar, Label torn off', null, 'jar, Label torn off'],
])('2: a past meal noted "%s", edited to %j, then new carbs', async (seeded, typed, wanted) => {
  const { page } = await open([meal({ note: seeded })])
  await tap(page, 'Past meals')
  await past(page).click()
  if (typed) await field(page, 'Food notes').fill(typed)
  await field(page, 'Carbs (g)').fill('31')
  expect((await field(page, 'Food notes').inputValue()).trim()).toBe(wanted)
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect((await stored(page))[0].note).toBe(wanted)
})

test('2: new carbs typed key by key take the source word only, never one of hers', async () => {
  const { page } = await open([meal({ note: '1 × cup, Label, Label torn off' })])
  await tap(page, 'Past meals')
  await past(page).click()
  await field(page, 'Carbs (g)').fill('')
  await field(page, 'Carbs (g)').pressSequentially('31')
  expect(await field(page, 'Food notes').inputValue()).toBe('1 × cup, Label torn off')
})

const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()

// Opens a Save screen for a new meal of 15 g.
async function newMeal(page) {
  await tap(page, 'Add a meal')
  await page.keyboard.type('15')
  await tap(page, 'Next')
  await heading(page, 'Save this meal')
}

async function changeFirst(page) {
  await tap(page, 'Past meals')
  await past(page).first().click()
  await heading(page, 'Change this meal')
}

const TOMORROW = '2026-03-12'

test.each([TOMORROW, '2062-03-11'])('3: a new meal dated %s is not stored', async (date) => {
  const { page } = await open()
  await newMeal(page)
  await field(page, 'Date').fill(date)
  await tap(page, 'Save')
  await heading(page, 'Save this meal')
  expect(await raw(page, 'katori.meals')).toBeNull()
})

test('3: a past meal cannot be moved to a later day than today', async () => {
  const { page } = await open([meal()])
  await changeFirst(page)
  await field(page, 'Date').fill(TOMORROW)
  await tap(page, 'Save')
  await heading(page, 'Change this meal')
  expect(await stored(page)).toEqual([meal()])
})

test.each([TODAY, '2026-03-10', '2025-01-01'])('3: a meal dated %s saves', async (date) => {
  const { page } = await open()
  await newMeal(page)
  await field(page, 'Date').fill(date)
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect((await stored(page))[0].date).toBe(date)
})

const LATER = meal({ date: '2062-03-11' })

test('3: a meal stored with a later date saves once its date is changed', async () => {
  const { page } = await open([LATER])
  await changeFirst(page)
  await field(page, 'Date').fill(TODAY)
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect(await stored(page)).toEqual([meal()])
})

test('3: a meal stored with a later date can be deleted', async () => {
  const { page } = await open([LATER])
  await changeFirst(page)
  await tap(page, 'Delete')
  await see(page, 'Deleted')
  expect(await stored(page)).toEqual([])
})

test('3: a cleared Date box does not store a later date again', async () => {
  const { page } = await open([LATER])
  await changeFirst(page)
  await field(page, 'Carbs (g)').fill('31')
  await field(page, 'Date').fill('')
  await tap(page, 'Save')
  await status(page, 'Not saved')
  expect(await stored(page)).toEqual([LATER])
})

test('3: a Save screen left open past midnight takes the new day', async () => {
  const { page } = await open()
  await newMeal(page)
  await page.clock.setFixedTime(new Date('2026-03-11T12:00:00Z'))
  await field(page, 'Date').fill(TOMORROW)
  await tap(page, 'Save')
  await status(page, 'Saved')
  expect((await stored(page))[0].date).toBe(TOMORROW)
})

// The two screens with their own Delete and Undo.
const LISTS = {
  meals: {
    key: 'katori.meals',
    title: 'Past meals',
    change: 'Change this meal',
    rows: past,
    items: (n) => Array.from({ length: n }, (_, i) => meal({ name: `Toast ${i + 1}` })),
  },
  foods: {
    key: 'katori.low',
    title: 'Low?',
    change: 'Change this food',
    rows: (page) => page.getByRole('list', { name: 'Quick foods' }).getByRole('button'),
    items: (n) => Array.from({ length: n }, (_, i) => ({ name: `Sweet ${i + 1}`, carbs: 10, note: '' })),
  },
}

// Opens the list on a phone-sized window and the first item's change screen.
async function toDelete(kind, size) {
  const all = kind.items(size)
  const { page } = kind.key === 'katori.low' ? await open(undefined, all) : await open(all)
  await page.setViewportSize({ width: 390, height: 664 })
  await tap(page, kind.title)
  await kind.rows(page).first().click()
  await heading(page, kind.change)
  return { page, all }
}

// Where to tap `name`: near its left end, its middle or its right end.
async function spot(page, name, end) {
  await button(page, name).scrollIntoViewIfNeeded()
  const { x, y, width, height } = await button(page, name).boundingBox()
  return [{ left: x + 6, middle: x + width / 2, right: x + width - 6 }[end], y + height / 2]
}

async function doubleTap(page, [x, y]) {
  await page.mouse.click(x, y)
  await page.mouse.click(x, y)
}

const listed = async (page, kind) => hers(JSON.parse(await raw(page, kind.key)))

const TAPS = Object.keys(LISTS).flatMap((name) =>
  [2, 15].flatMap((size) => ['left', 'middle', 'right'].map((end) => [name, size, end])),
)

test.each(TAPS)('2: %s, list of %i: double tap on the %s of Delete', async (name, size, end) => {
  const kind = LISTS[name]
  const { page, all } = await toDelete(kind, size)
  await doubleTap(page, await spot(page, 'Delete', end))
  await heading(page, kind.title)
  expect(await listed(page, kind)).toEqual(all.slice(1))
  expect(await count(page, 'Deleted')).toBe(1)
  expect(await button(page, 'Undo').count()).toBe(1)
})

test.each(TAPS)('2: %s, list of %i: double tap on the %s of Undo', async (name, size, end) => {
  const kind = LISTS[name]
  const { page, all } = await toDelete(kind, size)
  await tap(page, 'Delete')
  await heading(page, kind.title)
  await page.waitForTimeout(600)
  await doubleTap(page, await spot(page, 'Undo', end))
  await heading(page, kind.title)
  expect(await listed(page, kind)).toEqual(all)
  expect(await button(page, 'Undo').count()).toBe(0)
})

test.each(Object.keys(LISTS))('2: %s: Undo after half a second brings it back', async (name) => {
  const kind = LISTS[name]
  const { page, all } = await toDelete(kind, 2)
  await tap(page, 'Delete')
  await page.waitForTimeout(600)
  await tap(page, 'Undo')
  await expect.poll(() => listed(page, kind)).toEqual(all)
})

test.each(Object.keys(LISTS))('2: %s: Back right after Delete works', async (name) => {
  const { page } = await toDelete(LISTS[name], 2)
  await tap(page, 'Delete')
  await tap(page, 'Back')
  await heading(page, 'Usual meals')
})

test('2: quick taps on More all count', async () => {
  const { page } = await open()
  await tap(page, 'Add a meal')
  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Sample dal')
  await page.getByRole('button', { name: /Sample dal/ }).click()
  const more = await spot(page, 'More', 'middle')
  await doubleTap(page, more)
  await page.mouse.click(...more)
  await tap(page, 'Next')
  expect(await field(page, 'Food notes').inputValue()).toBe('2.5 × small bowl, Estimate')
})

// Damage that turns up after a screen is open. `bad item` keeps the good ones where they were,
// so only the check of every item stands between them and a write.
const DAMAGE = {
  'not JSON': () => '{bad',
  'one bad item': (all) => JSON.stringify([...all, { name: 'Odd', carbs: 'lots', note: '', date: TODAY }]),
}

// Each one stops just short of writing, and gives the tap that would write.
const ACTIONS = {
  save: async (page, kind) => {
    await tap(page, 'Back')
    await heading(page, kind.title)
    if (kind.key === 'katori.low') {
      await tap(page, 'Add a food')
      await field(page, 'Name').fill('Sample sweet')
    } else {
      await tap(page, 'Back')
      await newMeal(page)
    }
    return () => tap(page, 'Save')
  },
  change: async (page) => {
    await field(page, 'Name').fill('Changed')
    return () => tap(page, 'Save')
  },
  delete: async (page) => () => tap(page, 'Delete'),
  undo: async (page, kind) => {
    await tap(page, 'Delete')
    await heading(page, kind.title)
    await page.waitForTimeout(600)
    return () => tap(page, 'Undo')
  },
}

const HARMS = Object.keys(LISTS).flatMap((name) =>
  Object.keys(DAMAGE).flatMap((damage) => Object.keys(ACTIONS).map((action) => [name, damage, action])),
)

test.each(HARMS)('5a: %s, %s: %s does not write over it', async (name, damage, action) => {
  const kind = LISTS[name]
  const { page, all } = await toDelete(kind, 2)
  const write = await ACTIONS[action](page, kind)
  const damaged = DAMAGE[damage](all)
  await page.evaluate(([key, text]) => localStorage.setItem(key, text), [kind.key, damaged])
  await write()
  await status(page, 'Not saved')
  expect(await raw(page, kind.key)).toBe(damaged)
})

test.each(['change', 'delete'])('5b: after another tab saves, %s here touches no meal', async (action) => {
  const { page } = await open([meal()])
  await changeFirst(page)
  const write = await ACTIONS[action](page)

  const other = await page.context().newPage()
  other.setDefaultTimeout(5000)
  await other.goto(url)
  await addMeal(other)
  await status(other, 'Saved')
  const theirs = await raw(other, 'katori.meals')
  expect(JSON.parse(theirs)).toHaveLength(2)

  await write()
  await status(page, 'Not saved')
  expect(await raw(page, 'katori.meals')).toBe(theirs)
})

test('5c: the app asks the browser to keep her data when it starts', async () => {
  const { page } = await open()
  await page.addInitScript(() => {
    navigator.storage.persist = async () => {
      window.askedToKeep = true
      return true
    }
  })
  await page.reload()
  await expect.poll(() => page.evaluate(() => window.askedToKeep)).toBe(true)
})

// The first tap opens the next screen, so a double tap's second tap must not press what is there.
// Two real touch taps at one point, 150 ms apart.
async function touchTwice({ meals, foods, width, height, y, go }) {
  const context = await browser.newContext({
    timezoneId: 'Pacific/Kiritimati',
    viewport: { width, height },
    hasTouch: true,
  })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  await page.evaluate(
    ([meals, foods]) => {
      localStorage.setItem('katori.meals', meals)
      localStorage.setItem('katori.low', foods)
    },
    [JSON.stringify(meals), JSON.stringify(foods)],
  )
  await page.reload()
  await go?.(page)
  await page.touchscreen.tap(width / 2, y)
  await page.waitForTimeout(150)
  await page.touchscreen.tap(width / 2, y)
  return page
}

const many = (count, over) => Array.from({ length: count }, (_, i) => ({ ...over, name: `Sample ${i + 1}` }))
const storedFoods = async (page) => hers(JSON.parse(await raw(page, 'katori.low')))

test.each([
  [390, 844, 786],
  [390, 844, 814],
  [390, 664, 590],
  [375, 667, 618],
  [320, 568, 506],
  [320, 568, 534],
])('a double tap on a quick food at %i by %i, y %i, opens it and keeps it', async (width, height, y) => {
  const page = await touchTwice({
    meals: [],
    foods: many(10, { carbs: 15, note: '' }),
    width,
    height,
    y,
    go: (page) => tap(page, 'Low?'),
  })
  await button(page, 'Delete').waitFor()
  expect(await storedFoods(page)).toHaveLength(10)
})

test.each([
  [390, 844, 778],
  [390, 664, 608],
  [375, 667, 608],
  [320, 568, 506],
])('a double tap on a past meal at %i by %i, y %i, opens it and keeps it', async (width, height, y) => {
  const page = await touchTwice({
    meals: many(14, meal()),
    foods: [],
    width,
    height,
    y,
    go: async (page) => {
      await tap(page, 'Past meals')
      await past(page).first().waitFor()
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    },
  })
  await button(page, 'Delete').waitFor()
  expect(await stored(page)).toHaveLength(14)
})

test.each([554, 562, 567])(
  'a double tap in the strip under the bottom row, y %i, opens and saves nothing',
  async (y) => {
    const usual = ['Lentil soup', 'Vegetable rice bowl with a long made-up name', 'Toast']
    const page = await touchTwice({
      meals: usual.map((name) => meal({ name })),
      foods: [],
      width: 320,
      height: 568,
      y,
    })
    await page.waitForTimeout(100)
    await page.getByRole('heading', { name: 'Usual meals' }).waitFor({ timeout: 1000 })
    expect(await stored(page)).toHaveLength(3)
  },
)
