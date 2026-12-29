import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const raw = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})\b|\brgba?\(|\d*\.?\d+px\b/gi

test('colours and sizes are written only in src/tokens.css', async () => {
  const files = (await readdir(src, { recursive: true })).filter(
    (file) => /\.(css|tsx)$/.test(file) && file !== 'tokens.css' && !file.startsWith('find/'),
  )
  const found = []
  for (const file of files) {
    for (const [value] of (await readFile(src + file, 'utf8')).matchAll(raw)) found.push(`${file}: ${value}`)
  }
  expect(found).toEqual([])
})
