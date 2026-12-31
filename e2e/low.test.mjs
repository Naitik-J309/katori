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

// A fresh browser profile and server for each test, with any meals and foods already saved.
async function open(meals, foods) {
  const server = await serve(dist)
  onTestFinished(server.stop)
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(server.url)
  if (meals || foods) {
    await page.evaluate(
      ([meals, foods]) => {
        if (meals) localStorage.setItem('katori.meals', JSON.stringify(meals))
        if (foods) localStorage.setItem('katori.low', JSON.stringify(foods))
      },
      [meals, foods],
    )
    await page.reload()
  }
  return { server, context, page }
}

// The same, already on the list screen.
async function openLow(foods, meals) {
  const opened = await open(meals, foods)
  await tap(opened.page, 'Low?')
  return opened
}

const meal = (name) => ({ name, carbs: 30, calories: null, note: '', date: TODAY })
const food = (name, carbs = null, note = '') => ({ name, carbs, note })
const juice = food('Test juice', 15, 'blue cupboard')
const sweet = food('Sample sweet')
const drink = food('Pretend drink', 0)

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const cards = (page) => page.getByRole('list', { name: 'Usual meals' }).getByRole('button')
const rows = (page) => page.getByRole('list', { name: 'Quick foods' }).getByRole('button')
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()
const see = (page, text) => page.getByText(text).first().waitFor()
const status = (page, text) =>
  expect.poll(() => page.getByRole('status').innerText(), { timeout: 3000 }).toBe(text)
const foods = async (page) =>
  hers(await page.evaluate(() => JSON.parse(localStorage.getItem('katori.low') ?? '[]')))
const raw = (page, key) => page.evaluate((key) => localStorage.getItem(key), key)

const BOXES = ['Name', 'Carbs (g)', 'Note']
const values = (page) => Promise.all(BOXES.map((label) => field(page, label).inputValue()))
async function fill(page, ...entered) {
  for (const [i, value] of entered.entries()) await field(page, BOXES[i]).fill(value)
}
// Forced, so that a Save button that is switched off counts as storing nothing.
const save = (page) => button(page, 'Save').click({ force: true })

const EMPTY = 'You can add your own foods here.'
// What is left of the visible text, or of a row, once the expected words are taken out.
async function extra(locator, ...words) {
  let text = await locator.innerText()
  for (const word of words.sort((a, b) => b.length - a.length)) {
    expect(text).toContain(word)
    text = text.replaceAll(word, '')
  }
  return text.replace(/[\s·,]/g, '')
}
const placeholders = (page) =>
  page.locator('input, textarea').evaluateAll((boxes) => boxes.map((box) => box.placeholder).join(''))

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

test.each([
  [375, 548, [meal('Toast'), meal('Plain rice'), meal('Lentil soup')]],
  [390, 844, undefined],
])('at %i by %i, "Low?" is in thumb reach and not filled like "Add a meal"', async (width, height, meals) => {
  const { page } = await open(meals)
  await page.setViewportSize({ width, height })
  expect(await button(page, 'Low?').count()).toBe(1)
  if (meals) expect(await cards(page).count()).toBe(3)

  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  const box = await button(page, 'Low?').boundingBox()
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(width)
  expect(box.y + box.height).toBeLessThanOrEqual(height)
  expect(box.y + box.height).toBeGreaterThanOrEqual((height * 2) / 3)
  expect(box.width).toBeGreaterThanOrEqual(56)
  expect(box.height).toBeGreaterThanOrEqual(56)

  const fillOf = (name) => button(page, name).evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(await fillOf('Low?')).not.toBe(await fillOf('Add a meal'))

  await tap(page, 'Low?')
  await heading(page, 'Low?')
})

test('the empty list has only her own line, "Add a food" and "Back" to home', async () => {
  const { page } = await openLow()
  await heading(page, 'Low?')
  expect(await extra(page.locator('body'), 'Low?', EMPTY, 'Add a food')).toBe('')
  expect(await button(page, 'Back').count()).toBe(1)
  expect(await button(page, 'Add a food').count()).toBe(1)
  expect(await page.getByRole('button').count()).toBe(2)
  expect(await page.locator('input, textarea, li').count()).toBe(0)
  await tap(page, 'Back')
  await button(page, 'Add a meal').waitFor()
})

test('rows show the name, carbs only when known, and the note only when there is one', async () => {
  const { page } = await openLow([juice, sweet, drink])
  await heading(page, 'Low?')
  expect(await rows(page).count()).toBe(3)
  expect(await extra(rows(page).nth(0), 'Test juice', '15 g carbs', 'blue cupboard')).toBe('')
  expect(await extra(rows(page).nth(1), 'Sample sweet')).toBe('')
  expect(await extra(rows(page).nth(2), 'Pretend drink', '0 g carbs')).toBe('')
  const shown = ['Test juice', '15 g carbs', 'blue cupboard', 'Sample sweet', 'Pretend drink', '0 g carbs']
  expect(await extra(page.locator('body'), 'Low?', 'Add a food', ...shown)).toBe('')
})

test('"Add a food" stores what she typed, trimmed, in the order added', async () => {
  const { page } = await openLow()
  await tap(page, 'Add a food')
  await heading(page, 'Add a food')
  expect(await values(page)).toEqual(['', '', ''])
  expect(await placeholders(page)).not.toMatch(/\d/)
  expect(await extra(page.locator('body'), 'Add a food', ...BOXES, 'Save')).toBe('')
  expect(await button(page, 'Back').count()).toBe(1)

  await fill(page, '  Sample sweet  ')
  await save(page)
  await status(page, 'Saved')
  await heading(page, 'Low?')
  expect(await foods(page)).toStrictEqual([sweet])

  await tap(page, 'Add a food')
  await fill(page, 'Test juice', '15', '  blue cupboard ')
  await save(page)
  await status(page, 'Saved')
  await tap(page, 'Add a food')
  await fill(page, 'Pretend drink', '0')
  await save(page)
  await status(page, 'Saved')
  expect(await foods(page)).toStrictEqual([sweet, juice, drink])
  expect(await extra(rows(page).nth(1), 'Test juice', '15 g carbs', 'blue cupboard')).toBe('')
})

test('no name or negative carbs stores nothing, and neither does "Back"', async () => {
  const { page } = await openLow()
  await tap(page, 'Add a food')
  for (const [name, carbs] of [
    ['', '10'],
    ['   ', '10'],
    ['Test juice', '-5'],
  ]) {
    await fill(page, name, carbs)
    await save(page)
    await heading(page, 'Add a food')
    expect(await foods(page)).toEqual([])
  }
  await fill(page, 'Test juice', '5')
  await tap(page, 'Back')
  await heading(page, 'Low?')
  await see(page, EMPTY)
  expect(await foods(page)).toEqual([])

  await tap(page, 'Add a food')
  await fill(page, 'Sample sweet')
  await save(page)
  await status(page, 'Saved')
  await rows(page).click()
  for (const [name, carbs] of [
    [' ', ''],
    ['Sample sweet', '-1'],
  ]) {
    await fill(page, name, carbs)
    await save(page)
    await heading(page, 'Change this food')
    expect(await foods(page)).toStrictEqual([sweet])
  }
})

test('a food opens filled in, and a change keeps its place', async () => {
  const { page } = await openLow([sweet, juice, drink])
  await rows(page).nth(1).click()
  await heading(page, 'Change this food')
  expect(await values(page)).toEqual(['Test juice', '15', 'blue cupboard'])
  expect(await placeholders(page)).not.toMatch(/\d/)
  expect(await extra(page.locator('body'), 'Change this food', ...BOXES, 'Save', 'Delete')).toBe('')
  expect(await button(page, 'Back').count()).toBe(1)

  await fill(page, 'Test juice box', '', 'bag')
  await save(page)
  await status(page, 'Saved')
  await heading(page, 'Low?')
  expect(await foods(page)).toStrictEqual([sweet, food('Test juice box', null, 'bag'), drink])
})

test('"Delete" asks nothing and "Undo" puts the same food back in the same place', async () => {
  const { page } = await openLow([sweet, juice, drink])
  await rows(page).nth(1).click()
  await tap(page, 'Delete')
  await heading(page, 'Low?')
  await status(page, 'Deleted')
  expect(await rows(page).count()).toBe(2)
  expect(await foods(page)).toStrictEqual([sweet, drink])
  const shown = ['Sample sweet', 'Pretend drink', '0 g carbs', 'Deleted', 'Undo']
  expect(await extra(page.locator('body'), 'Low?', 'Add a food', ...shown)).toBe('')

  await tap(page, 'Undo')
  await expect.poll(() => rows(page).count()).toBe(3)
  expect(await foods(page)).toStrictEqual([sweet, juice, drink])
  expect(await button(page, 'Undo').count()).toBe(0)
})

test('"Undo" is gone after leaving the list, also when the only food was deleted', async () => {
  const { page } = await openLow([juice])
  await rows(page).click()
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  await button(page, 'Undo').waitFor()
  await see(page, EMPTY)
  await button(page, 'Add a food').waitFor()
  await page.waitForTimeout(600) // past the double-tap guard

  await tap(page, 'Back')
  await tap(page, 'Low?')
  await heading(page, 'Low?')
  expect(await button(page, 'Undo').count()).toBe(0)

  await tap(page, 'Add a food')
  await fill(page, 'Sample sweet')
  await save(page)
  await rows(page).click()
  await tap(page, 'Delete')
  await button(page, 'Undo').waitFor()
  await page.waitForTimeout(600) // a quicker tap on the same spot counts as a double tap
  await tap(page, 'Add a food')
  await tap(page, 'Back')
  await heading(page, 'Low?')
  expect(await button(page, 'Undo').count()).toBe(0)
})

test('two identical foods are changed and deleted separately', async () => {
  const { page } = await openLow([juice, sweet, juice])
  await rows(page).nth(2).click()
  await fill(page, 'Test juice', '15', 'bag')
  await save(page)
  await status(page, 'Saved')
  const bagged = { ...juice, note: 'bag' }
  expect(await foods(page)).toStrictEqual([juice, sweet, bagged])

  await rows(page).nth(2).click()
  await field(page, 'Note').fill(juice.note)
  await save(page)
  await status(page, 'Saved')
  await rows(page).nth(2).click()
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  expect(await foods(page)).toStrictEqual([juice, sweet])
  await tap(page, 'Undo')
  await expect.poll(() => foods(page)).toStrictEqual([juice, sweet, juice])
})

test('a save, delete or undo the phone cannot store says "Not saved" and changes nothing', async () => {
  const { page } = await openLow([juice])
  const entered = ['Sample sweet', '7', 'bag']
  await tap(page, 'Add a food')
  await fill(page, ...entered)
  await fillStorage(page)
  await save(page)
  await status(page, 'Not saved')
  expect(await values(page)).toEqual(entered)
  expect(await foods(page)).toStrictEqual([juice])

  // A reload lets storage work again.
  await page.reload()
  await tap(page, 'Low?')
  await rows(page).click()
  await fill(page, ...entered)
  await fillStorage(page)
  for (const name of ['Save', 'Delete']) {
    await tap(page, name)
    await status(page, 'Not saved')
    expect(await values(page)).toEqual(entered)
    expect(await foods(page)).toStrictEqual([juice])
  }

  await page.reload()
  await tap(page, 'Low?')
  await rows(page).click()
  await tap(page, 'Delete')
  await status(page, 'Deleted')
  await fillStorage(page)
  await tap(page, 'Undo')
  await status(page, 'Not saved')
  expect(await button(page, 'Undo').count()).toBe(1)
  expect(await foods(page)).toEqual([])
})

test('stored text that is not JSON is said to be unreadable and is not overwritten', async () => {
  const { page } = await open()
  await page.evaluate(() => localStorage.setItem('katori.low', 'not json {'))
  await page.reload()
  await tap(page, 'Low?')
  await see(page, "Saved foods can't be read")
  expect(await rows(page).count()).toBe(0)
  await tap(page, 'Add a food')
  await fill(page, 'Sample sweet')
  await save(page)
  await status(page, 'Not saved')
  expect(await raw(page, 'katori.low')).toBe('not json {')
})

test('with the internet cut, foods can be added, and are there after a reload', async () => {
  const { server, context, page } = await openLow([juice])
  await page.reload()
  await tap(page, 'Low?')
  expect(await rows(page).innerText()).toContain('Test juice')
  await workerReady(page)
  await server.stop()
  await context.setOffline(true)
  await page.reload()

  await tap(page, 'Low?')
  await tap(page, 'Add a food')
  await fill(page, 'Sample sweet')
  await save(page)
  await status(page, 'Saved')
  await page.reload()
  await tap(page, 'Low?')
  expect(await rows(page).count()).toBe(2)
  expect(await rows(page).nth(1).innerText()).toContain('Sample sweet')
})

test('adding, changing, deleting and undoing foods leaves her meals untouched', async () => {
  const { page } = await open([meal('Toast'), meal('Lentil soup')])
  const meals = await raw(page, 'katori.meals')
  const usual = await cards(page).allInnerTexts()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.mealWrites = 0
    Storage.prototype.setItem = function (key, value) {
      if (key === 'katori.meals') window.mealWrites++
      write.call(this, key, value)
    }
  })

  await tap(page, 'Low?')
  await tap(page, 'Add a food')
  await fill(page, 'Test juice')
  await save(page)
  await status(page, 'Saved')
  await rows(page).click()
  await fill(page, 'Test juice box')
  await save(page)
  await status(page, 'Saved')
  await rows(page).click()
  await tap(page, 'Delete')
  await tap(page, 'Undo')
  await expect.poll(() => rows(page).count()).toBe(1)
  await tap(page, 'Back')

  expect(await cards(page).allInnerTexts()).toEqual(usual)
  expect(await raw(page, 'katori.meals')).toBe(meals)
  expect(await page.evaluate(() => window.mealWrites)).toBe(0)
})

test('the "Low?" button, its list and both forms are dark with light text', async () => {
  const { page } = await open(undefined, [juice])
  const dark = async (locator) => {
    const { text, back } = await shades(locator)
    expect(back).toBeLessThan(0.3)
    expect(text).toBeGreaterThan(0.6)
  }
  await dark(button(page, 'Low?'))
  await tap(page, 'Low?')
  await dark(page.locator('body'))
  await dark(rows(page))
  await tap(page, 'Add a food')
  await dark(page.locator('body'))
  for (const label of BOXES) await dark(field(page, label))
  await tap(page, 'Back')
  await rows(page).click()
  await dark(page.locator('body'))
  for (const label of BOXES) await dark(field(page, label))
  await dark(button(page, 'Delete'))
})
