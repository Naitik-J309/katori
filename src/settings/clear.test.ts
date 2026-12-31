import { afterEach, expect, test, vi } from 'vitest'
import { deleteEverything } from './clear'

afterEach(() => vi.unstubAllGlobals())

test('clears what the phone holds for her', async () => {
  const clear = vi.fn()
  vi.stubGlobal('localStorage', { clear })
  const remove = vi.fn(async () => true)
  vi.stubGlobal('caches', { delete: remove })
  await deleteEverything()
  expect(clear).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledWith('food-list')
})

test('rejects when the food list cannot be deleted', async () => {
  vi.stubGlobal('localStorage', { clear: vi.fn() })
  vi.stubGlobal('caches', { delete: () => Promise.reject(new Error('refused')) })
  await expect(deleteEverything()).rejects.toThrow('refused')
})
