// Nothing is cut or runs off with text at 200%. Made-up meals and foods only.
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
  dist = await mkdtemp(join(tmpdir(), 'katori-large-text-'))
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

// Every font size in the app is one of these tokens, so doubling them is text at 200% with the
// screen and the spacing left as they are.
const BIG_TEXT = ':root{--t-figure:64px;--t-title:64px;--t-h2:40px;--t-body:34px;--t-small:30px}'

const NOW = new Date('2026-03-10T12:00:00Z')
const TODAY = '2026-03-11'
const meal = (over) => ({ name: 'Toast', carbs: 30, calories: null, note: '', date: TODAY, ...over })
const MEALS = [
  meal({ name: 'Lentil soup', carbs: 120.5, sugar: { value: '10.5', unit: 'mg/dL', time: '14:30' } }),
  meal({ name: 'Porridge', carbs: null }),
]

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()

async function open(width, height, percent, store = {}) {
  const context = await browser.newContext({
    timezoneId: 'Pacific/Kiritimati',
    viewport: { width, height },
    serviceWorkers: 'block',
  })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  await page.evaluate(
    (store) => {
      for (const [key, value] of Object.entries(store)) localStorage.setItem(key, value)
    },
    { 'katori.meals': JSON.stringify(MEALS), ...store },
  )
  await page.reload()
  if (percent === 200) await page.addStyleTag({ content: BIG_TEXT })
  return page
}

// What is wrong on the screen as it stands: sideways scroll, anything past the edge of the window or
// of a box that clips it, a word broken across lines, and a typed number wider than its box.
const faults = (page) =>
  page.evaluate(() => {
    const found = []
    if (document.documentElement.scrollWidth > innerWidth) found.push('sideways scroll')
    const outside = (element, box) => {
      for (let at = element; at && at !== document.body; at = at.parentElement) {
        const { left, right } =
          getComputedStyle(at).overflowX === 'visible'
            ? { left: 0, right: innerWidth }
            : at.getBoundingClientRect()
        if (box.left < left - 0.5 || box.right > right + 0.5) return true
      }
      return false
    }
    for (const element of document.querySelectorAll(':is(main, .find) *:not(svg, svg *)')) {
      const box = element.getBoundingClientRect()
      if (box.width && outside(element.parentElement, box))
        found.push(`off: ${element.tagName} ${element.textContent}`)
    }
    const walker = document.createTreeWalker(document.querySelector('main, .find'), NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const word of node.data.matchAll(/[^\s-]+/g)) {
        const range = document.createRange()
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        if (range.getClientRects().length > 1) found.push(`broken word: ${word[0]}`)
      }
    }
    const canvas = document.createElement('canvas').getContext('2d')
    for (const input of document.querySelectorAll('input:not([type=date], [type=time])')) {
      const { font, paddingLeft, paddingRight } = getComputedStyle(input)
      canvas.font = font
      const room = input.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight)
      if (canvas.measureText(input.value).width > room)
        found.push(`number cut: ${input.value} in ${Math.round(room)}px`)
    }
    return found
  })

const look = async (page, screen) => expect.soft(await faults(page), screen).toEqual([])

const SIZES = [
  [320, 568],
  [390, 844],
].flatMap(([width, height]) => [100, 200].map((percent) => [width, height, percent]))

test.each(SIZES)(
  'at %i by %i, text %i%%: Home, Past meals and a past meal',
  async (width, height, percent) => {
    const page = await open(width, height, percent, { 'katori.sugarUnit': 'mg/dL' })
    await button(page, 'Add a meal').waitFor()
    await look(page, 'Home')
    await tap(page, 'Past meals')
    await page.getByRole('list', { name: 'Past meals' }).waitFor()
    await look(page, 'Past meals')
    await page.getByRole('list', { name: 'Past meals' }).getByRole('button').first().click()
    await button(page, 'Delete').waitFor()
    await look(page, 'Change this meal')
  },
)

test.each(SIZES)(
  'at %i by %i, text %i%%: the number she types is all there',
  async (width, height, percent) => {
    const page = await open(width, height, percent)
    await tap(page, 'Add a meal')
    await page.keyboard.type('120.5')
    await look(page, 'Add a meal')
    await tap(page, 'Back')
    await tap(page, 'Past meals')
    await page.getByRole('list', { name: 'Past meals' }).getByRole('button').nth(1).click()
    await look(page, 'the unit choice')
    // Past the half second in which a tap on the card's spot is dropped.
    await page.waitForTimeout(600)
    await tap(page, 'mg/dL')
    await page.getByLabel('Sugar reading (mg/dL)').fill('120.5')
    await look(page, 'the sugar box')
  },
)

test.each(SIZES)('at %i by %i, text %i%%: Settings and what it asks', async (width, height, percent) => {
  const page = await open(width, height, percent)
  await tap(page, 'Settings')
  await look(page, 'Settings')
  // A title wider than the room beside the arrow moves under it, not into the margin.
  const spill = await page.locator('header').evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(spill, 'the Settings title').toBeLessThanOrEqual(0)
  await tap(page, 'Delete everything on this phone')
  await look(page, 'Are you sure?')
})

// A font may be wider than the one this computer draws with. So the longest numbers, four digits and
// a decimal, are looked at again in a wide one: Verdana on a Mac, DejaVu Sans on Linux.
const WIDE_FONT = ':root{--font:Verdana,"DejaVu Sans"}'
const LONG = {
  'katori.meals': JSON.stringify([
    meal({ name: 'Lentil soup', carbs: 1234.5, sugar: { value: '1234.5', unit: 'mg/dL', time: '14:30' } }),
    meal({ name: 'Porridge', carbs: null }),
  ]),
  'katori.low': JSON.stringify([{ name: 'Juice', carbs: 1234.5, note: '' }]),
}

test.each(SIZES)(
  'at %i by %i, text %i%%, wide font: long numbers stay whole',
  async (width, height, percent) => {
    const page = await open(width, height, percent, { 'katori.sugarUnit': 'mg/dL', ...LONG })
    await page.addStyleTag({ content: WIDE_FONT })
    const digit = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d')
      canvas.font = `100px ${getComputedStyle(document.body).fontFamily}`
      return canvas.measureText('0').width
    })
    expect(digit, 'a wide font is in use').toBeGreaterThan(63)
    const past = page.getByRole('list', { name: 'Past meals' })

    await button(page, 'Add a meal').waitFor()
    await look(page, 'Home')
    await tap(page, 'Past meals')
    await past.waitFor()
    await look(page, 'Past meals')
    await past.getByRole('button').first().click()
    await button(page, 'Delete').waitFor()
    await look(page, 'Change this meal')
    await tap(page, 'Back')
    await past.getByRole('button').nth(1).click()
    // Past the half second in which a tap on the card's spot is dropped.
    await page.waitForTimeout(600)
    await page.getByLabel('Sugar reading (mg/dL)').fill('1234.5')
    await look(page, 'the sugar box')
    await tap(page, 'Back')
    await tap(page, 'Back')

    await tap(page, 'Add a meal')
    await page.keyboard.type('1234.5')
    await look(page, 'Add a meal')
    await tap(page, 'Next')
    await look(page, 'Save this meal')
    await tap(page, 'Back')
    await tap(page, 'Back')

    await tap(page, 'Low?')
    await look(page, 'Low?')
    await tap(page, 'Back')

    await tap(page, 'Settings')
    await look(page, 'Settings')
    const spill = await page.locator('header').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect.soft(spill, 'the Settings title').toBeLessThanOrEqual(0)
    await tap(page, 'Delete everything on this phone')
    await look(page, 'Are you sure?')
  },
)

// The unit beside the sugar number may be narrow where the digits are wide, as with DejaVu Sans. A
// one-width font, which every computer has, is such a font. Room for two more digits is asked for.
test.each(SIZES)(
  'at %i by %i, text %i%%, one-width font: the sugar number has room to spare',
  async (width, height, percent) => {
    const page = await open(width, height, percent, { 'katori.sugarUnit': 'mg/dL', ...LONG })
    await page.addStyleTag({ content: ':root{--font:monospace}' })
    await tap(page, 'Past meals')
    await page.getByRole('list', { name: 'Past meals' }).getByRole('button').first().click()
    await button(page, 'Delete').waitFor()
    await look(page, 'Change this meal')
    const spare = await page.getByLabel('Sugar reading (mg/dL)').evaluate((input) => {
      const canvas = document.createElement('canvas').getContext('2d')
      canvas.font = getComputedStyle(input).font
      return (input.clientWidth - canvas.measureText(input.value).width) / canvas.measureText('0').width
    })
    expect(spare, 'room to spare, in digits').toBeGreaterThan(2)
  },
)

test.each(SIZES)(
  'at %i by %i, text %i%%: a meal of several dishes, and Save can be reached',
  async (width, height, percent) => {
    const page = await open(width, height, percent)
    const choose = async (name) => {
      await page.getByLabel('Dish name', { exact: true }).fill(name)
      await page.getByRole('button', { name: new RegExp(name) }).click()
    }
    // Past the half second in which a second tap on the same spot is dropped.
    const then = async (name) => {
      await tap(page, name)
      await page.waitForTimeout(600)
    }
    await tap(page, 'Add a meal')
    await tap(page, 'Find a dish')
    await choose('Sample dal')
    await look(page, 'the dish')
    await then('Add another dish')
    await choose('Sample halwa')
    await look(page, 'a dish with unknown carbs')
    await then('Add another dish')
    await look(page, 'the dishes so far')
    await tap(page, 'Back')
    await look(page, 'Leave these dishes?')
    await then('Keep them')
    await then('Next')
    await look(page, 'Save this meal with dishes')
    await page.getByLabel('Carbs in Sample halwa (g)').fill('1234.5')
    await look(page, 'the typed dish')
    await tap(page, 'Save')
    await expect.poll(() => page.getByRole('status').innerText()).toBe('Saved')
  },
)

test('text follows the size set on the phone', async () => {
  const page = await open(390, 844, 100)
  const sizes = () =>
    page.evaluate(() =>
      [document.body, document.querySelector('h1'), document.querySelector('main button')].map((el) =>
        Number.parseFloat(getComputedStyle(el).fontSize),
      ),
    )
  await button(page, 'Add a meal').waitFor()
  const before = await sizes()
  // The phone's setting reaches a web page only as the size of the root text, through this font.
  // Chrome does not know it, so the test sets the root size itself and reads the line that asks for it.
  await page.addStyleTag({ content: 'html{font-size:34px}' })
  const after = await sizes()
  for (const [i, size] of after.entries()) expect(size).toBeCloseTo(before[i] * 2, 0)
  const css = await readFile(join(root, 'src/tokens.css'), 'utf8')
  expect(css).toContain('font: -apple-system-body')
})
