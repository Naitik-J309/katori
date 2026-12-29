import { describe, expect, test } from 'vitest'
import { shownNumber, usualMeals } from './meals'

const today = '2026-03-11'
const meal = (name: string, carbs: number | null = 30, date = today, note = '') => ({
  name,
  carbs,
  calories: null,
  note,
  date,
})
const names = (list: ReturnType<typeof meal>[]) => usualMeals(list, today).map((m) => m.name)

describe('usualMeals', () => {
  test('counts today and the 13 days before, not the 14th', () => {
    const old = meal('Old', 30, '2026-02-25')
    const edge = meal('Edge', 30, '2026-02-26')
    expect(names([meal('Once'), meal('Old'), edge, edge, old, old, old])[0]).toBe('Edge')
  })

  test('most saved first, newest first in a tie, at most three', () => {
    const list = [meal('A'), meal('B'), meal('C', 30, '2026-03-10'), meal('D', 30, '2026-03-09')]
    expect(names([...list, meal('D', 30, '2026-03-08')])).toEqual(['D', 'A', 'B'])
  })

  test('same name and carbs is one meal, shown as its newest record', () => {
    const newest = meal(' soup ', 42, today, 'new note')
    const list = [newest, meal('Soup', 42, '2026-03-10', 'old note'), meal('Soup', 50, '2026-03-09')]
    const usual = usualMeals(list, today)
    expect(usual).toHaveLength(2)
    expect(usual[0]).toEqual(newest)
  })

  test('with no name, the note and carbs decide', () => {
    const list = [meal('', 30, today, 'Toast '), meal('', 30, today, 'toast'), meal('', 30, today, 'rice')]
    expect(usualMeals(list, today).map((m) => m.note)).toEqual(['Toast ', 'rice'])
  })

  test('unknown carbs and 0 are different meals', () => {
    expect(usualMeals([meal('Tea', null), meal('Tea', 0)], today)).toHaveLength(2)
  })

  test('`was` makes the earlier carbs the same meal, shown as the newest record', () => {
    const fixed = { ...meal('Soup', 35), was: [42] }
    expect(usualMeals([fixed, meal('Soup', 42, '2026-03-10')], today)).toEqual([fixed])
    const newest = meal('Soup', 42)
    const older = { ...meal('Soup', 35, '2026-03-10'), was: [42] }
    expect(usualMeals([newest, older], today)).toEqual([newest])
  })

  test('`was` joins only the same name, or the same note when unnamed', () => {
    const fixed = { ...meal('', 35, today, 'toast'), was: [42] }
    const list = [fixed, meal('', 42, today, 'Toast'), meal('', 42, today, 'rice')]
    expect(usualMeals(list, today)).toHaveLength(2)
    expect(usualMeals([fixed, meal('toast', 42)], today)).toHaveLength(2)
  })

  test('no meals gives none', () => {
    expect(usualMeals([], today)).toEqual([])
  })
})

test('shownNumber says "not known" for an unknown number, and keeps 0', () => {
  expect(shownNumber(null)).toBe('not known')
  expect(shownNumber(undefined)).toBe('not known')
  expect(shownNumber(0)).toBe('0')
  expect(shownNumber(30)).toBe('30')
})
