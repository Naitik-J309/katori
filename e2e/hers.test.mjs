// The helper the browser tests read her stored lists through.
import { expect, test } from 'vitest'
import { hers } from './hers.mjs'

const mark = (id, deleted = false) => ({ id, changed: 1, deleted })

test('gives what she has, without the marks and the deleted items', () => {
  const list = [
    { name: 'Toast', ...mark('a') },
    { name: 'Rice', ...mark('b', true) },
  ]
  expect(hers(list)).toEqual([{ name: 'Toast' }])
  expect(hers([{ name: 'Toast' }, { name: 'Toast' }])).toEqual([{ name: 'Toast' }, { name: 'Toast' }])
  expect(hers([])).toEqual([])
})

test.each([
  ['an item with only part of its marks', [{ id: 'a', changed: 1 }]],
  ['an item with an empty id', [mark('')]],
  ['marked and unmarked items together', [mark('a'), { name: 'Toast' }]],
  ['two items with one id', [mark('a'), mark('a', true)]],
])('throws on %s', (_, list) => {
  expect(() => hers(list)).toThrow()
})
