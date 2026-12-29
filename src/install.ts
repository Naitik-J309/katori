// True in a normal browser tab. The installed app says so through the manifest's display mode,
// or, on the iPhone, through navigator.standalone.
export function inBrowserTab() {
  // Not there when the app is rendered without a browser.
  if (typeof window === 'undefined') return false
  const iPhoneApp = (navigator as Navigator & { standalone?: boolean }).standalone
  return !iPhoneApp && !matchMedia('(display-mode: standalone)').matches
}
