import { describe, expect, test } from 'vitest'
import { joinCopies } from './join'
import type { Meal } from './meals'

const meal = (name: string, carbs = 30) => ({ name, carbs, calories: null, note: '', date: '2026-03-01' })
const marked = (id: string, changed: number, deleted = false, name = id): Meal => ({
  ...meal(name),
  id,
  changed,
  deleted,
})
const copy = (meals: unknown, foods: unknown = []) => ({ meals, foods })
const names = (list: { name: string }[]) => list.map((item) => item.name)
// Joined both ways round, which must hold the same items.
function joined(a: unknown, b: unknown): Meal[] {
  const one = joinCopies(copy(a), copy(b)).meals
  const other = joinCopies(copy(b), copy(a)).meals
  const byId = (list: Meal[]) => [...list].sort((x, y) => String(x.id).localeCompare(String(y.id)))
  expect(byId(other)).toEqual(byId(one))
  return one
}

describe('joinCopies', () => {
  test('the newest change wins', () => {
    const old = marked('a', 1, false, 'Soup')
    const fixed = marked('a', 2, false, 'Green soup')
    expect(joined([old], [fixed])).toEqual([fixed])
  })

  test('a deleted item stays deleted against the copy that still has it', () => {
    const had = marked('a', 1)
    const gone = marked('a', 2, true)
    expect(joined([had], [gone])).toEqual([gone])
  })

  test('a change newer than the delete, such as Undo, brings it back', () => {
    const back = marked('a', 3)
    expect(joined([marked('a', 2, true)], [back])).toEqual([back])
  })

  test('at the same time, the delete wins, and two different changes give one of them', () => {
    expect(joined([marked('a', 5)], [marked('a', 5, true)])).toEqual([marked('a', 5, true)])
    expect(joined([marked('a', 5, false, 'X')], [marked('a', 5, false, 'Y')])).toHaveLength(1)
  })

  test('nothing is doubled, what only one has is kept, and new meals stay ahead of old ones', () => {
    const [x, y, z, w] = ['x', 'y', 'z', 'w'].map((id) => marked(id, 1))
    const out = joined([y, x], [z, x, w])
    expect(names(out).sort()).toEqual(['w', 'x', 'y', 'z'])
    expect(names(joinCopies(copy([y, x]), copy([z, x, w])).meals)).toEqual(['y', 'z', 'x', 'w'])
    expect(joined(out, out)).toEqual(out)
    expect(joined(out, [x])).toEqual(out)
  })

  test('a sugar reading added in one copy survives a later carb fix in the other', () => {
    const sugar = { value: '7.2', unit: 'mmol/L', time: '10:00' } as const
    const read = { ...marked('a', 2), sugar }
    const fixed = { ...marked('a', 3), carbs: 50 }
    expect(joined([read], [fixed])).toEqual([{ ...fixed, sugar }])
  })

  test('either way round gives the same order', () => {
    const [x, y, z, w] = ['x', 'y', 'z', 'w'].map((id) => marked(id, 1))
    const one = joinCopies(copy([y, x]), copy([z, x, w])).meals
    expect(joinCopies(copy([z, x, w]), copy([y, x])).meals).toEqual(one)
  })

  test('older data with no ids is the same items in both copies', () => {
    // The two teas are identical, and one copy has one more of them.
    const old = [meal('Rice'), meal('Tea'), meal('Tea')]
    expect(names(joined(old, structuredClone(old)))).toEqual(['Rice', 'Tea', 'Tea'])
    expect(names(joined(old, [meal('Tea'), ...old])).sort()).toEqual(['Rice', 'Tea', 'Tea', 'Tea'])
  })

  test('older data that one copy has since changed or deleted follows that change', () => {
    const old = [meal('Rice'), meal('Tea')]
    const [rice, tea] = joinCopies(copy(old), copy([])).meals
    const later = [
      { ...rice, carbs: 50, changed: 7 },
      { ...tea, deleted: true, changed: 7 },
    ]
    expect(joined(old, later)).toEqual(later)
  })

  test('Low? foods are joined the same way, new ones staying at the end', () => {
    const food = (id: string) => ({ name: id, carbs: 15, note: '', id, changed: 1, deleted: false })
    const a = copy([], [food('juice'), food('mine')])
    const b = copy([], [food('juice'), food('yours')])
    expect(names(joinCopies(a, b).foods)).toEqual(['juice', 'mine', 'yours'])
  })

  test('the two copies are not touched', () => {
    const a = copy([meal('Tea')], [])
    const b = copy([marked('b', 1)], [])
    const before = structuredClone([a, b])
    joinCopies(a, b)
    expect([a, b]).toEqual(before)
  })

  test.each([
    ['nothing', undefined],
    ['text', 'not a copy'],
    ['no meals', { foods: [] }],
    ['no foods', { meals: [] }],
    ['meals that are not a list', copy('[]')],
    ['a meal that is nothing', copy([null])],
    ['a meal with text for carbs', copy([{ ...meal('Tea'), carbs: 'lots' }])],
    ['a food with no note', copy([], [{ name: 'Juice', carbs: 15 }])],
    ['a time that is not a number', copy([{ ...marked('a', 1), changed: 'now' }])],
    ['only some of the marks', copy([{ ...meal('Tea'), id: 'a' }])],
    ['one id twice', copy([marked('a', 1), marked('a', 2)])],
  ])('a copy with %s is refused, on either side', (_, damaged) => {
    expect(() => joinCopies(damaged, copy([]))).toThrow()
    expect(() => joinCopies(copy([]), damaged)).toThrow()
  })
})
