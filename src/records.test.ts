import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { addFood, changeFood, restoreFood, savedFoods } from './low/foods'
import { addMeal, changeMeal, type Meal, restoreMeal, savedMeals } from './meals'

const store = new Map<string, string>()
const stored = (key = 'katori.meals') => JSON.parse(store.get(key) ?? '[]')
const marks = { id: expect.any(String), changed: expect.any(Number), deleted: false }
const meal = (name: string): Meal => ({ name, carbs: 30, calories: null, note: '', date: '2026-03-01' })
const shown = () => savedMeals() as Meal[]
const seed = (list: unknown, key = 'katori.meals') => store.set(key, JSON.stringify(list))

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  })
  vi.useFakeTimers({ now: 1000 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('older data opens with nothing lost, the same ids every time, and nothing written', () => {
  // The first has no calories entry, as an earlier version saved it. The last two are identical.
  const old = [{ name: 'Old soup', carbs: 12, note: '', date: '2026-02-01' }, meal('Tea'), meal('Tea')]
  seed(old)
  const text = store.get('katori.meals')
  const read = shown()
  expect(read).toEqual(old.map((m) => ({ ...m, id: expect.any(String), changed: 0, deleted: false })))
  expect(new Set(read.map((m) => m.id)).size).toBe(3)
  expect(shown()).toEqual(read)
  expect(store.get('katori.meals')).toBe(text)
})

test('an id stays with its item when others are saved, and never repeats', () => {
  seed([meal('Tea')])
  const [tea] = shown()
  addMeal(meal('Rice'))
  expect(shown()[1]).toEqual(tea)
  // An older version of the app left open could still add the same meal with no marks.
  seed([meal('Tea'), ...stored()])
  expect(new Set(shown().map((m) => m.id)).size).toBe(3)
})

test('a new meal gets its own id and time, even as a repeat of a saved one', () => {
  const [first] = addMeal(meal('Tea'))
  expect(first).toEqual({ ...meal('Tea'), ...marks, changed: 1000 })
  const [again] = addMeal(first)
  expect(again.id).not.toBe(first.id)
})

test('a change, a sugar reading too, keeps the id and moves the time on', () => {
  const [first] = addMeal(meal('Tea'))
  const sugar = { value: '6', unit: 'mmol/L' as const, time: '' }
  // The clock has not moved, or has gone back.
  const [read] = changeMeal(0, first, { ...meal('Tea'), sugar })
  expect(read).toEqual({ ...meal('Tea'), sugar, id: first.id, changed: 1001, deleted: false })
  vi.setSystemTime(5000)
  const [fixed] = changeMeal(0, read, { ...meal('Tea'), sugar, carbs: 20 })
  expect(fixed).toMatchObject({ id: first.id, changed: 5000, carbs: 20, was: [30] })
  vi.setSystemTime(9000)
  const { id: _, changed, deleted: __, ...same } = fixed
  expect(changeMeal(0, fixed, same)[0].changed).toBe(changed)
})

test('Delete only marks the meal, and Undo brings it back in its place with a newer time', () => {
  seed([meal('A'), meal('B'), meal('C')])
  const [, b] = shown()
  const left = changeMeal(1, b)
  expect(left.map((m) => m.name)).toEqual(['A', 'C'])
  expect(shown()).toEqual(left)
  expect(stored()[1]).toEqual({ ...meal('B'), id: b.id, changed: 1000, deleted: true })
  // Places are counted without the deleted one.
  expect(changeMeal(1, left[1], meal('C2')).map((m) => m.name)).toEqual(['A', 'C2'])
  expect(() => changeMeal(1, b)).toThrow()
  const back = restoreMeal(1, b)
  expect(back.map((m) => m.name)).toEqual(['A', 'B', 'C2'])
  expect(back[1]).toEqual({ ...meal('B'), id: b.id, changed: 1001, deleted: false })
  expect(stored()).toHaveLength(3)
})

test('Low? foods are marked, hidden and brought back the same way', () => {
  seed([{ name: 'Juice', carbs: 15, note: '' }], 'katori.low')
  expect(savedFoods()).toEqual([
    { name: 'Juice', carbs: 15, note: '', id: expect.any(String), changed: 0, deleted: false },
  ])
  const [juice, sweet] = addFood({ name: 'Sweet', carbs: null, note: '' })
  expect(sweet).toEqual({ name: 'Sweet', carbs: null, note: '', ...marks, changed: 1000 })
  expect(changeFood(0, juice)).toEqual([sweet])
  expect(savedFoods()).toEqual([sweet])
  expect(stored('katori.low')).toHaveLength(2)
  expect(restoreFood(0, juice).map((f) => f.name)).toEqual(['Juice', 'Sweet'])
  expect(changeFood(1, sweet, { name: 'Sweets', carbs: 5, note: '' })[1]).toMatchObject({
    id: sweet.id,
    changed: 1001,
  })
})

test.each([
  ['an id that is not text', { id: 7, changed: 1, deleted: false }],
  ['an empty id', { id: '', changed: 1, deleted: false }],
  ['a time that is not a number', { id: 'a', changed: '1', deleted: false }],
  ['a mark that is not true or false', { id: 'a', changed: 1, deleted: 'no' }],
  ['only some of the marks', { id: 'a' }],
])('a meal with %s is refused and left as it is', (_, over) => {
  seed([{ ...meal('Tea'), ...over }])
  const text = store.get('katori.meals')
  expect(savedMeals()).toBeNull()
  expect(() => addMeal(meal('Rice'))).toThrow()
  expect(store.get('katori.meals')).toBe(text)
})
