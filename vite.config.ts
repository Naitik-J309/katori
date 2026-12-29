import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The service worker. Each build caches its own files, and the app is served from the oldest
// complete one, so a newer version waits until she taps "Update", which deletes the older one
// (src/update.ts). Never skipping ahead here holds even after the app is closed and opened again.
const worker = `
const cacheName = 'katori-' + version

// Fully downloaded versions, oldest first. The first is the one in use.
async function downloaded() {
  const names = (await caches.keys()).filter((name) => name.startsWith('katori-'))
  const index = await Promise.all(names.map((name) => caches.match('/', { cacheName: name })))
  return names.filter((_, i) => index[i])
}

async function install() {
  const cache = await caches.open(cacheName)
  await cache.addAll(files.map((file) => new Request(file, { cache: 'reload' })))
  // Keeps the version in use and this one. Any in between was never used.
  const [inUse] = await downloaded()
  const unused = (name) => name.startsWith('katori-') && name !== inUse && name !== cacheName
  await Promise.all((await caches.keys()).filter(unused).map((name) => caches.delete(name)))
  for (const page of await self.clients.matchAll({ includeUncontrolled: true })) page.postMessage('downloaded')
}

self.addEventListener('install', (event) => event.waitUntil(install()))

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const wanted = event.request.mode === 'navigate' ? '/' : event.request
  event.respondWith(
    downloaded()
      .then(([inUse]) => inUse && caches.match(wanted, { cacheName: inUse, ignoreVary: true }))
      .then((hit) => hit || fetch(event.request)),
  )
})
`

// Writes sw.js with the list of built files.
// ponytail: only bundled files are cached; add public/ files to the list when there are any.
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    enforce: 'post', // so that index.html is already in the bundle
    async generateBundle(_, bundle) {
      const built = Object.values(bundle)
      const content = JSON.stringify(built.map((o) => (o.type === 'chunk' ? o.code : o.source)))
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
      const version = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
      const files = ['/', ...built.map((o) => `/${o.fileName}`).filter((f) => f !== '/index.html')]
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const version = '${version.slice(0, 16)}'\nconst files = ${JSON.stringify(files)}\n${worker}`,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), offline()],
})
