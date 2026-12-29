import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The service worker. There is no skipWaiting on purpose: a new version waits
// until the app is closed, and never replaces the open one.
const worker = `
const cacheName = 'katori-' + version

self.addEventListener('install', (event) => {
  const requests = files.map((file) => new Request(file, { cache: 'reload' }))
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)))
})

self.addEventListener('activate', (event) => {
  const old = (name) => name.startsWith('katori-') && name !== cacheName
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter(old).map((n) => caches.delete(n)))))
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const wanted = event.request.mode === 'navigate' ? '/' : event.request
  event.respondWith(
    caches
      .open(cacheName)
      .then((cache) => cache.match(wanted, { ignoreVary: true }))
      .then((hit) => hit ?? fetch(event.request)),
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
