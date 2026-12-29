import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './tokens.css'
import './app.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Keeps the app opening without internet. There is no worker in `npm run dev`, so that failure is ignored.
navigator.serviceWorker
  ?.register('/sw.js')
  .then((worker) => {
    // Has the worker check that it still holds a copy of the app (vite.config.ts).
    const newest = worker.waiting ?? worker.active
    newest?.postMessage('start')
    // The phone can keep the app open for days, so look for a new version when it comes back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') worker.update().catch(() => {})
    })
  })
  .catch(() => {})
// Asks the browser not to clear saved meals when the phone runs low on space.
navigator.storage?.persist?.()
