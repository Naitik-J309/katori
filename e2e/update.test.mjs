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
  temp = await mkdtemp(join(tmpdir(), 'katori-update-'))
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
  const asked = []
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    asked.push(pathname)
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
  return { url, stop, asked }
}

// Her local date is a day ahead of the UTC date at this moment.
const NOW = new Date('2026-03-10T12:00:00Z')

const meal = (over) => ({ name: '', carbs: 30, calories: null, note: '', date: '2026-03-01', ...over })
const soup = meal({ name: 'Lentil soup', carbs: 42, note: 'with lemon' })
// As an earlier version saved it: no calories entry.
const old = { name: 'Old soup', carbs: 12, note: '', date: '2026-02-01' }

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const field = (page, label) => page.getByLabel(label, { exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor()
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('katori.meals') ?? '[]'))

async function newPage(context, url) {
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(NOW)
  await page.goto(url)
  return page
}

// Its own copy of the build, visited once and then reloaded under the service worker.
async function open(meals = [soup]) {
  const dir = await mkdtemp(join(temp, 'site-'))
  await cp(dist, dir, { recursive: true })
  const server = await serve(dir)
  onTestFinished(server.stop)
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' })
  onTestFinished(() => context.close())
  const page = await newPage(context, server.url)
  await page.evaluate((list) => localStorage.setItem('katori.meals', JSON.stringify(list)), meals)
  await page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 5000)),
    ]),
  )
  await page.reload()
  await button(page, 'Add a meal').waitFor()
  return { dir, server, context, page, title: await page.title() }
}

const VERSION = /^const version = '[0-9a-f]{16}'/
const SECOND = '2222222222222222'
const THIRD = '3333333333333333'

// Puts a newer build on the server: another title and another version.
async function deploy(dir, title, version, missing) {
  const index = await readFile(join(dir, 'index.html'), 'utf8')
  await writeFile(join(dir, 'index.html'), index.replace(/<title>.*<\/title>/, `<title>${title}</title>`))
  const worker = await readFile(join(dir, 'sw.js'), 'utf8')
  expect(worker).toMatch(VERSION)
  let next = worker.replace(VERSION, `const version = '${version}'`)
  if (missing) next = next.replace('const files = [', `const files = ['${missing}', `)
  await writeFile(join(dir, 'sw.js'), next)
}

const installing = (page) =>
  page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).installing))

// Asks the server for a new version and waits until any download has ended.
async function check(page) {
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration()).update()
  })
  await expect.poll(() => installing(page), { timeout: 8000 }).toBe(false)
}

const line = (page) => page.getByText('A new version is ready')
const ready = async (page) => {
  await line(page).waitFor({ timeout: 8000 })
  await button(page, 'Update').waitFor()
}
const noLine = async (page) => {
  expect(await line(page).count()).toBe(0)
  expect(await button(page, 'Update').count()).toBe(0)
}
// Long enough for a late line, or a worker that takes over by itself, to show.
const settle = (page) => page.waitForTimeout(1500)

const updated = async (page, title) => {
  await page.waitForFunction((wanted) => document.title === wanted, title, { timeout: 8000 })
  await button(page, 'Add a meal').waitFor()
}

async function offline(server, context) {
  await server.stop()
  await context.setOffline(true)
}

const mark = (page) =>
  page.evaluate(() => {
    window.stillOpen = true
  })
const stillOpen = (page) => page.evaluate(() => window.stillOpen)

test('U1: no line on a first visit, a reload, or a worker change with the same app files', async () => {
  const { dir, page } = await open()
  await settle(page)
  await noLine(page)

  const worker = await readFile(join(dir, 'sw.js'), 'utf8')
  expect(worker).toMatch(VERSION)
  await writeFile(join(dir, 'sw.js'), `${worker}\n// same app files\n`)
  await check(page)
  await settle(page)
  await noLine(page)
  await page.reload()
  await button(page, 'Add a meal').waitFor()
  await settle(page)
  await noLine(page)
})

test('U1: a downloaded newer build shows the line and "Update" on home', async () => {
  const { dir, page } = await open()
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  expect(await page.getByRole('status').count()).toBe(1)
})

test('U2: the new version waits for "Update": open, reloaded, reopened and offline', async () => {
  const { dir, server, context, page, title } = await open()
  await mark(page)
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await settle(page)
  expect(await stillOpen(page)).toBe(true)
  expect(await page.title()).toBe(title)

  await page.reload()
  await ready(page)
  expect(await page.title()).toBe(title)

  for (const open of context.pages()) await open.close()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const again = await newPage(context, server.url)
  await ready(again)
  await settle(again)
  expect(await again.title()).toBe(title)

  await offline(server, context)
  await again.reload()
  await ready(again)
  expect(await again.title()).toBe(title)
})

test('U3: a download during a meal shows no line off home, reloads nothing and keeps her typing', async () => {
  const { dir, page } = await open()
  await mark(page)
  await tap(page, 'Add a meal')
  await field(page, 'Carbs (g)').fill('17')
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await settle(page)
  await noLine(page)
  expect(await field(page, 'Carbs (g)').inputValue()).toBe('17')

  await tap(page, 'Find a dish')
  await field(page, 'Dish name').fill('Sample dal')
  await noLine(page)
  expect(await field(page, 'Dish name').inputValue()).toBe('Sample dal')
  await page.getByRole('button', { name: /Sample dal/ }).click()
  await tap(page, 'Next')
  await heading(page, 'Save this meal')
  await field(page, 'Name').fill('Dal at home')
  await settle(page)
  await noLine(page)
  expect(await field(page, 'Name').inputValue()).toBe('Dal at home')
  expect(await stillOpen(page)).toBe(true)

  await tap(page, 'Save')
  await ready(page)
  await tap(page, 'Past meals')
  await heading(page, 'Past meals')
  await noLine(page)
  await page.getByRole('list', { name: 'Past meals' }).getByRole('button').first().click()
  await heading(page, 'Change this meal')
  await field(page, 'Name').fill('Green soup')
  await settle(page)
  await noLine(page)
  expect(await field(page, 'Name').inputValue()).toBe('Green soup')
  expect(await stillOpen(page)).toBe(true)
})

test('U4: "Update" loads the new version and the line is gone', async () => {
  const { dir, page } = await open()
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await tap(page, 'Update')
  await updated(page, 'Second')
  await settle(page)
  await noLine(page)

  await page.reload()
  await updated(page, 'Second')
  await settle(page)
  await noLine(page)
})

test('U5: after the update every meal is unchanged and the new version opens offline', async () => {
  const meals = [soup, old, meal({ name: 'Mystery stew', carbs: null, calories: 0 })]
  const { dir, server, context, page } = await open(meals)
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await tap(page, 'Update')
  await updated(page, 'Second')
  expect(await stored(page)).toStrictEqual(meals)

  await offline(server, context)
  await page.reload()
  await updated(page, 'Second')
  expect(await stored(page)).toStrictEqual(meals)
  expect(await page.getByRole('list', { name: 'Usual meals' }).innerText()).toContain('Lentil soup')
})

test('U5: "Update" works with the server off once the new version has downloaded', async () => {
  const { dir, server, context, page } = await open()
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await offline(server, context)
  await tap(page, 'Update')
  await updated(page, 'Second')
  expect(await stored(page)).toStrictEqual([soup])
})

test('U6: a half-downloaded build shows no line and the old version opens offline', async () => {
  const { dir, server, context, page, title } = await open()
  await deploy(dir, 'Second', SECOND, '/not-there.js')
  await check(page)
  expect(server.asked).toContain('/not-there.js')
  await settle(page)
  await noLine(page)

  await offline(server, context)
  await page.reload()
  await updated(page, title)
  await settle(page)
  await noLine(page)
})

test('U7: a second newer build replaces the pending one and "Update" loads the latest', async () => {
  const { dir, page } = await open()
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await deploy(dir, 'Third', THIRD)
  await check(page)
  await settle(page)
  await ready(page)
  await tap(page, 'Update')
  await updated(page, 'Third')
  await settle(page)
  await noLine(page)
})

test('U7: the line goes away when the server goes back to the version in use', async () => {
  const { dir, page, title } = await open()
  await deploy(dir, 'Second', SECOND)
  await check(page)
  await ready(page)
  await cp(dist, dir, { recursive: true, force: true })
  await check(page)
  await settle(page)
  await page.reload()
  await updated(page, title)
  await settle(page)
  await noLine(page)
})

test('U8: coming back to the front asks for a new version, without a reload', async () => {
  const { dir, page, title } = await open()
  // Past the check the browser makes by itself after a page load.
  await settle(page)
  await mark(page)
  await deploy(dir, 'Second', SECOND)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await ready(page)
  expect(await stillOpen(page)).toBe(true)
  expect(await page.title()).toBe(title)
})
