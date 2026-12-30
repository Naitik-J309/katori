import { afterEach, expect, test, vi } from 'vitest'
import { deleteEverything } from './clear'

afterEach(() => vi.unstubAllGlobals())

test('clears what the phone holds for her', async () => {
  const clear = vi.fn()
  vi.stubGlobal('localStorage', { clear })
  await deleteEverything()
  expect(clear).toHaveBeenCalledOnce()
})
