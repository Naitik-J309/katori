import { cp, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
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

vi.setConfig({ testTimeout: 60_000 })

let temp
let dist
let browser

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'katori-recover-'))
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

// `answers` maps a path to { status, type, body, delay }. With no status the real file is sent,
// after the delay.
async function serve(dir, port = 0) {
  const asked = []
  const answers = new Map()
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    asked.push(pathname)
    const answer = answers.get(pathname)
    if (answer?.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay).unref())
    if (answer?.status) {
      response.writeHead(answer.status, {
        'content-type': answer.type ?? 'text/plain',
        'cache-control': 'no-store',
      })
      response.end(answer.body ?? '')
      return
    }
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
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  const used = server.address().port
  const stop = () =>
    new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    })
  return { url: `http://localhost:${used}/`, port: used, stop, asked, answers }
}

const webPage = { status: 200, type: 'text/html', body: '<!doctype html><title>Not found</title>' }

// Dated today, so that they are on her "Usual meals" list.
const date = new Date().toLocaleDateString('en-CA')
const meal = (over) => ({ name: '', carbs: 30, calories: null, note: '', date, ...over })
const soup = meal({ name: 'Lentil soup', carbs: 42, note: 'with lemon' })
const meals = [soup, meal({ name: 'Plain rice', carbs: 28 })]

const NOT_STARTED = 'Katori did not start. Your saved meals are not touched.'
const NO_INTERNET = 'No internet. Try again once you are online.'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tap = (page, name) => button(page, name).click()
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('katori.meals') ?? '[]'))
const shown = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true })

async function newContext(options) {
  const context = await browser.newContext(options)
  onTestFinished(() => context.close())
  return context
}

async function newPage(context, url, options) {
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(url, options)
  return page
}

const workerReady = (page) =>
  page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 8000)),
    ]),
  )

async function copyOfBuild() {
  const dir = await mkdtemp(join(temp, 'site-'))
  await cp(dist, dir, { recursive: true })
  return dir
}

// Its own copy of the build, visited once and then reloaded under the service worker.
async function open(contextOptions) {
  const dir = await copyOfBuild()
  const site = { server: await serve(dir) }
  onTestFinished(() => site.server.stop())
  const context = await newContext(contextOptions)
  const page = await newPage(context, site.server.url)
  await page.evaluate((list) => localStorage.setItem('katori.meals', JSON.stringify(list)), meals)
  await workerReady(page)
  await page.reload()
  await button(page, 'Add a meal').waitFor()
  return { dir, site, context, page, title: await page.title() }
}

const VERSION = /^const version = '[0-9a-f]{16}'/
const SECOND = '2222222222222222'
const THIRD = '3333333333333333'

// Puts a newer build on the server: another title and version, and the JS and CSS under new names,
// as a real release has. The files of the older build are gone from the server.
async function deploy(dir, title, version, { js = (code) => code } = {}) {
  let index = await readFile(join(dir, 'index.html'), 'utf8')
  let worker = await readFile(join(dir, 'sw.js'), 'utf8')
  expect(worker).toMatch(VERSION)
  worker = worker.replace(VERSION, `const version = '${version}'`)
  index = index.replace(/<title>.*<\/title>/, `<title>${title}</title>`)
  const names = {}
  for (const name of await readdir(join(dir, 'assets'))) {
    const kind = extname(name).slice(1)
    if (kind !== 'js' && kind !== 'css') continue
    const next = `${version.slice(0, 4)}-${name}`
    await rename(join(dir, 'assets', name), join(dir, 'assets', next))
    index = index.replaceAll(`/assets/${name}`, `/assets/${next}`)
    worker = worker.replaceAll(`/assets/${name}`, `/assets/${next}`)
    expect(worker).toContain(`/assets/${next}`)
    names[kind] = `/assets/${next}`
  }
  expect(Object.keys(names).sort()).toEqual(['css', 'js'])
  const code = await readFile(join(dir, names.js), 'utf8')
  await writeFile(join(dir, names.js), js(code))
  await writeFile(join(dir, 'index.html'), index)
  await writeFile(join(dir, 'sw.js'), worker)
  return names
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

async function offline(site, context) {
  await site.server.stop()
  await context.setOffline(true)
}

async function online(site, context, dir) {
  site.server = await serve(dir, site.server.port)
  await context.setOffline(false)
}

// Her meals are on the screen and in storage, unchanged.
async function mealsThere(page) {
  expect(await stored(page)).toStrictEqual(meals)
  expect(await page.getByRole('list', { name: 'Usual meals' }).innerText()).toContain('Lentil soup')
}

async function opensOffline(site, context, page, title) {
  await offline(site, context)
  await page.reload()
  await updated(page, title)
  await mealsThere(page)
}

// The server has a newer version that is not whole. It must not be offered.
async function neverInstalled(breakIt) {
  const { dir, site, context, page, title } = await open()
  await breakIt(dir, site.server)
  await check(page)
  await settle(page)
  await noLine(page)
  await opensOffline(site, context, page, title)
  await noLine(page)
}

const recoveryScreen = async (page) => {
  await shown(page, NOT_STARTED).waitFor({ timeout: 10_000 })
  await button(page, 'Start again').waitFor()
}

// She taps "Update" to a build that throws at start.
async function broken(contextOptions) {
  const app = await open(contextOptions)
  await deploy(app.dir, 'Second', SECOND, { js: (code) => `throw new Error('broken on purpose');\n${code}` })
  await check(app.page)
  await ready(app.page)
  const thrown = app.page.waitForEvent('pageerror')
  await tap(app.page, 'Update')
  expect((await thrown).message).toContain('broken on purpose')
  return app
}

// Takes built files out of the app's caches, so that with the server off they are nowhere.
const forget = (page, pattern) =>
  page.evaluate(async (source) => {
    let gone = 0
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        if (new RegExp(source).test(request.url) && (await cache.delete(request))) gone += 1
      }
    }
    return gone
  }, pattern.source)

const cacheNames = (page) => page.evaluate(async () => (await caches.keys()).sort())
const registrations = (page) =>
  page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map((r) => [r.scope, r.active?.scriptURL]),
  )
// Every key and value, as stored.
const everything = (page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  )

const mark = (page) =>
  page.evaluate(() => {
    window.stillOpen = true
  })
const stillOpen = (page) => page.evaluate(() => window.stillOpen)

// A cache and storage entries that are not the app's to clear.
async function addOthers(page) {
  await page.evaluate(async () => {
    await (await caches.open('other')).put('/kept', new Response('kept'))
    localStorage.setItem('katori.note', ' {"spaced":  1}\n')
    localStorage.setItem('other-key', 'crème brûlée')
  })
}

// The broken build is on her phone, a good one is now on the server, and she taps "Start again".
async function recover({ dir, page }) {
  // Only the button: after an offline tap the message above it has changed.
  await button(page, 'Start again').waitFor({ timeout: 10_000 })
  // The files on the server are the broken ones, so the good release drops the planted line.
  await deploy(dir, 'Third', THIRD, { js: (code) => code.replace(/^throw new Error.*\n/, '') })
  await mark(page)
  await tap(page, 'Start again')
  await updated(page, 'Third')
  expect(await stillOpen(page)).toBeUndefined()
}

// As recover(), then waits until the worker has its copy. Nothing more is deployed.
async function recoveredAndSettled(app) {
  await recover(app)
  await workerReady(app.page)
  await expect.poll(() => installing(app.page), { timeout: 8000 }).toBe(false)
}

// Tapping "Start again" when no new copy can be had changes nothing.
async function clearsNothing(page) {
  const before = {
    caches: await cacheNames(page),
    registrations: await registrations(page),
    storage: await everything(page),
  }
  expect(before.caches.some((name) => name.startsWith('katori-'))).toBe(true)
  expect(before.registrations).toHaveLength(1)
  await mark(page)
  await tap(page, 'Start again')
  await shown(page, NO_INTERNET).waitFor({ timeout: 10_000 })
  await settle(page)
  expect(await stillOpen(page)).toBe(true)
  expect(await cacheNames(page)).toStrictEqual(before.caches)
  expect(await registrations(page)).toStrictEqual(before.registrations)
  expect(await everything(page)).toStrictEqual(before.storage)
}

test('R1: a new version whose JS file answers 404 is never installed', async () => {
  await neverInstalled(async (dir, server) => {
    const { js } = await deploy(dir, 'Second', SECOND)
    server.answers.set(js, { status: 404 })
  })
})

test('R2: a new version whose JS file is a web page is never installed', async () => {
  await neverInstalled(async (dir, server) => {
    const { js } = await deploy(dir, 'Second', SECOND)
    server.answers.set(js, webPage)
  })
})

test('R3: a new version whose CSS file is a web page is never installed', async () => {
  await neverInstalled(async (dir, server) => {
    const { css } = await deploy(dir, 'Second', SECOND)
    server.answers.set(css, webPage)
  })
})

test('R4: a new version whose index.html points at a file not in its list is never installed', async () => {
  await neverInstalled(async (dir) => {
    const stale = await readFile(join(dir, 'index.html'), 'utf8')
    await deploy(dir, 'Second', SECOND)
    await writeFile(join(dir, 'index.html'), stale)
    const worker = await readFile(join(dir, 'sw.js'), 'utf8')
    const wanted = stale.match(/\/assets\/[^"']+\.js/)[0]
    expect(worker).not.toContain(`"${wanted}"`)
  })
})

test('R5: once the host serves the right file, the same version is downloaded and offered', async () => {
  const { dir, site, page } = await open()
  const { js } = await deploy(dir, 'Second', SECOND)
  site.server.answers.set(js, webPage)
  await check(page)
  await settle(page)
  site.server.answers.delete(js)
  await check(page)
  await ready(page)
  await tap(page, 'Update')
  await updated(page, 'Second')
  await mealsThere(page)
})

test('R6: after "Update" to a build that throws at start, the screen shows with one button', async () => {
  const { page } = await broken()
  await recoveryScreen(page)
  expect(await page.getByRole('button').count()).toBe(1)
})

test('R7: with the cached JS gone and the server off, the screen shows', async () => {
  const { site, context, page } = await open()
  expect(await forget(page, /\/assets\/.*\.js$/)).toBeGreaterThan(0)
  await offline(site, context)
  await page.reload()
  await recoveryScreen(page)
})

test('R8: at 390 px the screen is dark, readable, with a big button and no sideways scroll', async () => {
  const { site, context, page } = await open({ viewport: { width: 390, height: 844 } })
  // The CSS is gone as well: it must not be white on white then either.
  expect(await forget(page, /\/assets\//)).toBeGreaterThan(1)
  await offline(site, context)
  await page.reload()
  await recoveryScreen(page)

  const shot = (await page.screenshot()).toString('base64')
  const text = await shown(page, NOT_STARTED).elementHandle()
  const tapped = await button(page, 'Start again').elementHandle()
  const seen = await page.evaluate(
    async ({ shot, text, tapped }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${shot}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const paint = canvas.getContext('2d', { willReadFrequently: true })
      const luminance = ([r, g, b]) => {
        const [x, y, z] = [r, g, b].map((v) =>
          v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
        )
        return 0.2126 * x + 0.7152 * y + 0.0722 * z
      }
      // What is really painted in the four corners.
      paint.drawImage(image, 0, 0)
      const corners = [
        [2, 2],
        [image.width - 3, 2],
        [2, image.height - 3],
        [image.width - 3, image.height - 3],
      ].map(([x, y]) => [...paint.getImageData(x, y, 1, 1).data])
      // The colour of the element's text over the backgrounds behind it.
      const contrast = (element) => {
        const layers = []
        for (let at = element; at; at = at.parentElement) layers.unshift(getComputedStyle(at).backgroundColor)
        const mix = (colours) => {
          paint.fillStyle = `rgb(${corners[0].slice(0, 3).join(',')})`
          paint.fillRect(0, 0, 1, 1)
          for (const colour of colours) {
            paint.fillStyle = colour
            paint.fillRect(0, 0, 1, 1)
          }
          return luminance(paint.getImageData(0, 0, 1, 1).data)
        }
        const behind = mix(layers)
        const front = mix([...layers, getComputedStyle(element).color])
        return (Math.max(behind, front) + 0.05) / (Math.min(behind, front) + 0.05)
      }
      return {
        corners: corners.map(luminance),
        text: contrast(text),
        button: contrast(tapped),
        width: document.documentElement.scrollWidth,
      }
    },
    { shot, text, tapped },
  )
  for (const corner of seen.corners) expect(corner).toBeLessThan(0.1)
  expect(seen.text).toBeGreaterThanOrEqual(4.5)
  expect(seen.button).toBeGreaterThanOrEqual(4.5)
  expect((await tapped.boundingBox()).height).toBeGreaterThanOrEqual(44)
  expect(seen.width).toBeLessThanOrEqual(390)
})

test('R9: a healthy app never shows the screen, online and offline', async () => {
  const { site, context, page } = await open()
  const never = async () => {
    await page.waitForTimeout(12_000)
    expect(await shown(page, NOT_STARTED).count()).toBe(0)
    expect(await button(page, 'Start again').count()).toBe(0)
    await button(page, 'Add a meal').waitFor()
  }
  await never()
  await offline(site, context)
  await page.reload()
  await never()
})

test('R10: JS that arrives after 8 s shows the app, and no screen stays', async () => {
  const dir = await copyOfBuild()
  const server = await serve(dir)
  onTestFinished(server.stop)
  const [js] = (await readdir(join(dir, 'assets'))).filter((name) => name.endsWith('.js'))
  server.answers.set(`/assets/${js}`, { delay: 8000 })
  const context = await newContext()
  const started = Date.now()
  const page = await newPage(context, server.url, { waitUntil: 'commit' })
  await button(page, 'Add a meal').waitFor({ timeout: 15_000 })
  expect(Date.now() - started).toBeGreaterThanOrEqual(8000)
  await settle(page)
  expect(await shown(page, NOT_STARTED).count()).toBe(0)
  expect(await button(page, 'Start again').count()).toBe(0)
})

test('R11: "Start again" clears only the app caches and loads the good build', async () => {
  const app = await broken()
  const { page } = app
  await recoveryScreen(page)
  await addOthers(page)
  const old = (await cacheNames(page)).filter((name) => name.startsWith('katori-'))
  expect(old.length).toBeGreaterThan(0)
  const before = await everything(page)

  await recover(app)
  const after = await cacheNames(page)
  expect(after.filter((name) => old.includes(name))).toEqual([])
  expect(after).toContain('other')
  expect(await everything(page)).toStrictEqual(before)
})

test('R12: offline, "Start again" clears nothing and says so, and works once back online', async () => {
  const app = await broken()
  const { dir, site, context, page } = app
  await recoveryScreen(page)
  await addOthers(page)
  await offline(site, context)
  await clearsNothing(page)

  await online(site, context, dir)
  await recover(app)
  expect(await stored(page)).toStrictEqual(meals)
})

test('R13: with /sw.js answering 500, "Start again" clears nothing', async () => {
  const { site, page } = await broken()
  await recoveryScreen(page)
  await addOthers(page)
  site.server.answers.set('/sw.js', { status: 500 })
  await clearsNothing(page)
})

test('R14: after "Start again" the app opens offline without another release', async () => {
  const app = await broken()
  await recoveredAndSettled(app)
  await opensOffline(app.site, app.context, app.page, 'Third')
})

test('R15: the same with a second tab open while she taps the button', async () => {
  const app = await broken()
  await recoveryScreen(app.page)
  const second = await newPage(app.context, app.site.server.url)
  await recoveryScreen(second)
  await recoveredAndSettled(app)
  await opensOffline(app.site, app.context, app.page, 'Third')
})
