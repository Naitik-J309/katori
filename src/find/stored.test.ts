import { expect, test } from 'vitest'
import { sample } from './sample-foods'
import { checkList, removeStoredList } from './stored'

const [first, ...rest] = sample.foods
const withFood = (over: object) => ({ ...sample, foods: [{ ...first, ...over }, ...rest] })

test('a whole list passes the check', () => {
  expect(checkList(sample)).toBe(sample)
})

test.each([
  ['nothing', null],
  ['no credits', { foods: sample.foods }],
  ['no foods', { ...sample, foods: [] }],
  ['a credit that is not text', { ...sample, credits: { a: 1 } }],
  ['a food with no name', withFood({ name: undefined })],
  ['two foods with one id', { ...sample, foods: [first, first] }],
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
