import { appendFile, cp, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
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

async function buildFrom(from, outDir) {
  // vitest sets NODE_ENV to "test", which would not give the build she gets.
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ root: from, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = before
  }
}

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'katori-install-'))
  dist = join(temp, 'dist')
  await buildFrom(root, dist)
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

async function open() {
  const server = await serve(dist)
  onTestFinished(server.stop)
  const context = await browser.newContext()
  onTestFinished(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(server.url)
  return { server, context, page }
}

// Any CSS colour as [r, g, b], so "#000" and "rgb(0, 0, 0)" compare equal.
const rgb = (page, color) =>
  page.evaluate((value) => {
    const paint = document.createElement('canvas').getContext('2d')
    paint.fillStyle = value
    paint.fillRect(0, 0, 1, 1)
    return [...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, color)

async function background(page) {
  const css = await readFile(join(root, 'src/tokens.css'), 'utf8')
  return rgb(page, css.match(/--bg:\s*([^;]+);/)[1].trim())
}

// The linked manifest, with each icon's address made absolute.
const manifest = (page) =>
  page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]')
    if (!link) throw new Error('no manifest is linked')
    const json = await (await fetch(link.href)).json()
    const icons = (json.icons ?? []).map((icon) => ({ ...icon, src: new URL(icon.src, link.href).href }))
    return { ...json, url: link.href, icons }
  })

const appleIcon = (page) =>
  page.evaluate(() => {
    const link = document.querySelector('link[rel="apple-touch-icon"]')
    if (!link) throw new Error('no apple-touch-icon is linked')
    return link.href
  })

// Size and pixels of a PNG file, as brightness from 0 (black) to 1 (white).
const picture = (page, src) =>
  page.evaluate(async (url) => {
    const response = await fetch(url)
    const blob = await response.blob()
    const start = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
    const image = await createImageBitmap(blob)
    const { width, height } = image
    const paint = new OffscreenCanvas(width, height).getContext('2d')
    paint.drawImage(image, 0, 0)
    const { data } = paint.getImageData(0, 0, width, height)
    const light = (x, y) => {
      const i = (y * width + x) * 4
      return (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
    }
    const corners = [light(0, 0), light(width - 1, 0), light(0, height - 1), light(width - 1, height - 1)]
    let marked = 0
    let middle = 0
    for (let y = height >> 2; y < (height * 3) >> 2; y++)
      for (let x = width >> 2; x < (width * 3) >> 2; x++) {
        middle++
        if (light(x, y) > Math.max(...corners) + 0.3) marked++
      }
    let opaque = true
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) opaque = false
    return {
      png: String.fromCharCode(...start) === '\x89PNG',
      size: `${width}x${height}`,
      corner: Math.max(...corners),
      marked: marked / middle,
      opaque,
    }
  }, src)

test('I1: the page links a manifest that opens Katori full screen in the dark', async () => {
  const { page } = await open()
  const found = await manifest(page)
  expect(found).toMatchObject({
    name: 'Katori',
    short_name: 'Katori',
    start_url: '/',
    scope: '/',
    display: 'standalone',
  })
  const bg = await background(page)
  expect(await rgb(page, found.background_color)).toEqual(bg)
  expect(await rgb(page, found.theme_color)).toEqual(bg)
})

test('I2: the icons exist at their sizes, opaque, with a light mark on dark', async () => {
  const { page } = await open()
  const { icons } = await manifest(page)
  const has = (size, purpose) =>
    icons.some(
      (icon) =>
        icon.sizes === size &&
        icon.src.endsWith('.png') &&
        (!purpose || (icon.purpose ?? '').split(' ').includes(purpose)),
    )
  expect(has('192x192')).toBe(true)
  expect(has('512x512')).toBe(true)
  expect(has('512x512', 'maskable')).toBe(true)

  const all = [...icons, { src: await appleIcon(page), sizes: '180x180' }]
  for (const { src, sizes } of all) {
    const found = await picture(page, src)
    expect(found, src).toMatchObject({ png: true, size: sizes, opaque: true })
    expect(found.corner, src).toBeLessThan(0.3)
    expect(found.marked, src).toBeGreaterThan(0.02)
  }
})

test('I3: the page has the iPhone tags', async () => {
  const { page } = await open()
  const content = (name) => page.locator(`meta[name="${name}"]`).getAttribute('content')
  expect(await content('apple-mobile-web-app-capable')).toBe('yes')
  expect(await content('mobile-web-app-capable')).toBe('yes')
  expect(await content('apple-mobile-web-app-status-bar-style')).toBe('black')
  expect(await content('apple-mobile-web-app-title')).toBe('Katori')
  expect(await rgb(page, await content('theme-color'))).toEqual(await background(page))
})

test('I4: after one visit, the app, manifest and icons load with the server off', async () => {
  const { server, context, page } = await open()
  await page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no active service worker')), 5000)),
    ]),
  )
  const found = await manifest(page)
  const files = [found.url, await appleIcon(page), ...found.icons.map((icon) => icon.src)]
  await server.stop()
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: 'Add a meal', exact: true }).waitFor()
  for (const file of files)
    expect(await page.evaluate(async (url) => (await fetch(url)).ok, file), file).toBe(true)
})

const version = async (dir) =>
  (await readFile(join(dir, 'sw.js'), 'utf8')).match(/^const version = '([0-9a-f]{16})'/)?.[1]

test('I5: a change to only an icon or only the manifest is a new version', async () => {
  const project = join(temp, 'project')
  const skip = ['node_modules', '.git', 'dist']
  await cp(root, project, { recursive: true, filter: (from) => !skip.includes(basename(from)) })
  await symlink(join(root, 'node_modules'), join(project, 'node_modules'))
  const rebuild = async (name) => {
    const out = join(temp, name)
    await buildFrom(project, out)
    return version(out)
  }

  const first = await version(dist)
  expect(first).toBeDefined()
  // The same files give the same version, so a difference below means something.
  expect(await rebuild('same')).toBe(first)

  const files = await readdir(join(project, 'public'), { recursive: true })
  const icon = files.find((file) => file.endsWith('.png'))
  const json = files.find((file) => /\.webmanifest$|manifest\.json$/.test(file))
  // Bytes after the end of a PNG, or a blank line in JSON, change the file and nothing else.
  await appendFile(join(project, 'public', icon), '\n')
  const second = await rebuild('icon')
  expect(second).not.toBe(first)
  await appendFile(join(project, 'public', json), '\n')
  expect(await rebuild('manifest')).not.toBe(second)
})
