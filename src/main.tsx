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
navigator.serviceWorker?.register('/sw.js').catch(() => {})
// Asks the browser not to clear saved meals when the phone runs low on space.
navigator.storage?.persist?.()
