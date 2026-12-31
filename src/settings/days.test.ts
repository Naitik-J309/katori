// Made-up meals only.
import { expect, test } from 'vitest'
import { daysSaved } from './days'

const on = (...dates: string[]) =>
  dates.map((date) => ({ name: 'Toast', carbs: 30, calories: null, note: '', date }))

test('counts the days, not the meals, in the last 7 days and the 7 before', () => {
  const meals = on(
    '2026-03-14', // today
    '2026-03-14',
    '2026-03-08', // first of the last 7
    '2026-03-07', // last of the 7 before
    '2026-03-03',
    '2026-03-01', // first of the 7 before
    '2026-02-28', // too old
    '2026-03-15', // not yet
  )
  expect(daysSaved(meals, '2026-03-14')).toEqual({ last: 2, before: 3 })
})

test('with no meals it is none of 7, and a month or year end is crossed by the calendar', () => {
  expect(daysSaved([], '2026-01-03')).toEqual({ last: 0, before: 0 })
  expect(daysSaved(on('2025-12-28', '2025-12-27', '2025-12-21'), '2026-01-03')).toEqual({
    last: 1,
    before: 2,
  })
})
