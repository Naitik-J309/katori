import { useEffect, useState } from 'react'

// Fully downloaded versions of the app, oldest (the one in use) first. sw.js reads them the same way.
async function downloaded() {
  const names = (await caches.keys()).filter((name) => name.startsWith('katori-'))
  const index = await Promise.all(names.map((cacheName) => caches.match('/', { cacheName })))
  return names.filter((_, i) => index[i])
}

// Deletes the older versions, so that the reload gets the newest. Saved meals are not in a cache.
async function load() {
  const older = (await downloaded()).slice(0, -1)
  await Promise.all(older.map((name) => caches.delete(name)))
  location.reload()
}

// What loads the new version, or undefined while there is none.
export function useUpdate() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    // Not there outside https and localhost.
    if (!('caches' in window)) return
    const look = () => downloaded().then((versions) => setReady(versions.length > 1))
    navigator.serviceWorker.addEventListener('message', look)
    navigator.serviceWorker.startMessages()
    look()
    return () => navigator.serviceWorker.removeEventListener('message', look)
  }, [])
  return ready ? load : undefined
}
