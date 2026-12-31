import { expect, test, vi } from 'vitest'
import { sample } from './sample-foods'
import { checkList, keepList, removeStoredList } from './stored'

const [first, ...rest] = sample.foods
const withFood = (over: object) => ({ ...sample, foods: [{ ...first, ...over }, ...rest] })

test('a whole list passes the check', () => {
  expect(checkList(sample)).toBe(sample)
})

test.each([
  ['nothing', null],
  ['no credits', { count: sample.count, foods: sample.foods }],
  ['no foods', { ...sample, count: 0, foods: [] }],
  ['a credit that is not text', { ...sample, credits: { a: 1 } }],
  ['a food with no name', withFood({ name: undefined })],
  ['two foods with one id', { ...sample, count: 2, foods: [first, first] }],
  ['other names that are not a list', withFood({ other_names: 'daal' })],
  ['an unknown unit', withFood({ unit: 'cup' })],
  ['an unknown tag', withFood({ tag: 'Guess' })],
  ['carbs as text', withFood({ carbs_100g: '10' })],
  ['carbs below 0', withFood({ carbs_100g: -1 })],
  ['carbs that are not a number', withFood({ kcal_100g: Number.NaN })],
  ['a portion with no carbs entry', withFood({ portions: [{ name: 'bowl', calories: null }] })],
  ['no sources', withFood({ sources: undefined })],
  ['a source with no page', withFood({ sources: { carbs: { source: 'a' }, calories: null } })],
  ['no warnings list', withFood({ look: undefined })],
])('a list with %s is refused', (_, list) => {
  expect(() => checkList(list)).toThrow('food list')
})

test('with no Cache Storage, removing the list does nothing', async () => {
  await expect(removeStoredList()).resolves.toBeUndefined()
})

const many = (count: number) => ({
  credits: sample.credits,
  count,
  foods: Array.from({ length: count }, (_, i) => ({ ...first, id: `made-${i}` })),
})

test.each([
  ['more than 100 g of carbs per 100 g', withFood({ carbs_100g: 101 })],
  ['no count of its foods', { credits: sample.credits, foods: sample.foods }],
  ['fewer foods than it says', { ...many(3), count: 4 }],
])('a list with %s is refused', (_, list) => {
  expect(() => checkList(list)).toThrow('food list')
})

test('a list much shorter than the kept one does not replace it', async () => {
  const put = vi.fn()
  vi.stubGlobal('caches', {
    open: async () => ({ put }),
    match: async () => new Response(JSON.stringify(many(10))),
  })
  await expect(keepList(many(4))).rejects.toThrow('food list')
  expect(put).not.toHaveBeenCalled()
  await keepList(many(5))
  expect(put).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
})
