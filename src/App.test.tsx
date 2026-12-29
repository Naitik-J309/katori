import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import * as app from './App'

// Either kind of export will do.
const found = app as { App?: ComponentType; default?: ComponentType }
const App = (found.App ?? found.default) as ComponentType

test('with no storage at all, the app still renders the empty home', () => {
  const html = renderToStaticMarkup(<App />)
  expect(html).toContain('No meals yet')
  expect(html).toContain('Add a meal')
})
