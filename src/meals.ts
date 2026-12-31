import { changeItem, live, type Marks, marksOk, newMarks, restoreItem, withMarks } from './records'
import type { Sugar } from './sugar/sugar'

// An unknown number is null, never 0.
export type Meal = {
  name: string
  carbs: number | null
  calories: number | null
  note: string
  date: string // YYYY-MM-DD
  was?: (number | null)[] // carbs it had before a fix, so it stays the same usual meal
  sugar?: Sugar // one reading after the meal, checked where it is shown
} & Partial<Marks> // every saved meal has them

const KEY = 'katori.meals'

// Throws unless this is a list of items that pass `ok`, and gives each one its marks. Deleted items are
// in the list too.
export function markedList<T extends Partial<Marks>>(
  list: unknown,
  ok: (item: Partial<T>) => boolean,
  what: string,
) {
  if (!Array.isArray(list) || !list.every((item) => item && marksOk(item) && ok(item)))
    throw new Error(`cannot read ${what}`)
  return withMarks<T>(list)
}

// Stored text that fails the check throws, so that damaged data is never written over.
export const readList = <T extends Partial<Marks>>(key: string, ok: (item: Partial<T>) => boolean): T[] =>
  markedList<T>(JSON.parse(localStorage.getItem(key) ?? '[]'), ok, key)

// What a screen shows: null when the saved list cannot be read, which is not the same as empty.
export function savedList<T>(read: () => T[]): T[] | null {
  try {
    // With no storage at all, as when the tests draw the app outside a browser, nothing is saved.
    return typeof localStorage === 'undefined' ? [] : read()
  } catch {
    return null
  }
}

// ponytail: one localStorage list, rewritten on each save; move to IndexedDB if it nears the 5 MB limit.
export const isMeal = (meal: Partial<Meal>) =>
  typeof meal.date === 'string' &&
  typeof meal.name === 'string' &&
  typeof meal.note === 'string' &&
  (meal.carbs === null || typeof meal.carbs === 'number') &&
  (meal.was === undefined || Array.isArray(meal.was))

const read = () => readList<Meal>(KEY, isMeal)

export const savedMeals = () => savedList(() => live(read()))

// Newest first. Throws when the meal was not stored.
export function addMeal(meal: Meal): Meal[] {
  const meals = [{ ...meal, ...newMarks() }, ...read()]
  localStorage.setItem(KEY, JSON.stringify(meals))
  return live(meals)
}

// Stores the list after `edit`. Throws when it was not stored.
function rewrite(edit: (meals: Meal[]) => void): Meal[] {
  const meals = read()
  edit(meals)
  localStorage.setItem(KEY, JSON.stringify(meals))
  return live(meals)
}

// Puts `next` in the place of the meal at `index`, or takes it out when there is no `next`.
// `old` is the meal she was shown; another one in its place is not touched.
export function changeMeal(index: number, old: Meal, next?: Meal): Meal[] {
  return rewrite((meals) => changeItem(meals, index, old, next && fixed(old, next)))
}

export function restoreMeal(index: number, meal: Meal): Meal[] {
  return rewrite((meals) => restoreItem(meals, index, meal))
}

// Same name (or note) with new carbs is the same meal put right; anything else is another meal.
function fixed(old: Meal, next: Meal): Meal {
  if (!label(old)[1] || JSON.stringify(label(old)) !== JSON.stringify(label(next))) return next
  const had = [...(old.was ?? []), ...(old.carbs === next.carbs ? [] : [old.carbs])]
  // Put back to carbs it had before: what came after them was never true, so it joins nothing.
  const back = had.indexOf(next.carbs)
  const was = back < 0 ? had : had.slice(0, back)
  return was.length ? { ...next, was } : next
}

export function today(): string {
  return new Date().toLocaleDateString('en-CA')
}

export function shownNumber(value: number | null | undefined): string {
  return value == null ? 'not known' : String(value)
}

// Same name and carbs is one meal. With no name, the note stands in for it.
function label({ name, note }: Meal): [string, string] {
  const plain = (text: string) => text.trim().toLowerCase()
  return [plain(name) ? 'name' : 'note', plain(name) || plain(note)]
}
const sameAs = (meal: Meal) => JSON.stringify([...label(meal), meal.carbs])

// The three meals saved most in the 14 days up to `day`, newest first in a tie.
// Each is given as its newest record.
export function usualMeals(meals: Meal[], day: string): Meal[] {
  const from = new Date(`${day}T00:00:00Z`)
  from.setUTCDate(from.getUTCDate() - 13)
  const first = from.toISOString().slice(0, 10)
  // A fixed meal and what it was before are one meal.
  const joined = new Map<string, string>()
  const group = (key: string): string => {
    const next = joined.get(key)
    return next ? group(next) : key
  }
  for (const meal of meals) {
    for (const carbs of meal.was ?? []) {
      const before = group(sameAs({ ...meal, carbs }))
      const now = group(sameAs(meal))
      if (before !== now) joined.set(before, now)
    }
  }
  const found = new Map<string, { meal: Meal; count: number }>()
  for (const meal of meals) {
    if (meal.date < first) continue
    const key = group(sameAs(meal))
    const seen = found.get(key)
    if (!seen) found.set(key, { meal, count: 1 })
    else {
      seen.count += 1
      if (meal.date > seen.meal.date) seen.meal = meal
    }
  }
  // The list is newest saved first, and this sort keeps that order between equals.
  return [...found.values()]
    .sort((a, b) => b.count - a.count || b.meal.date.localeCompare(a.meal.date))
    .slice(0, 3)
    .map((entry) => entry.meal)
}
