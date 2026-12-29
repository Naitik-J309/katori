// An unknown number is null, never 0.
export type Meal = {
  name: string
  carbs: number | null
  calories: number | null
  note: string
  date: string // YYYY-MM-DD
}

const KEY = 'katori.meals'

// Throws if the stored list cannot be read, so that it is never written over.
// ponytail: one localStorage list, rewritten on each save; move to IndexedDB if it nears the 5 MB limit.
function read(): Meal[] {
  return JSON.parse(localStorage.getItem(KEY) ?? '[]')
}

export function savedMeals(): Meal[] {
  try {
    return read()
  } catch {
    return []
  }
}

// Newest first. Throws when the meal was not stored.
export function addMeal(meal: Meal): Meal[] {
  const meals = [meal, ...read()]
  localStorage.setItem(KEY, JSON.stringify(meals))
  return meals
}

export function today(): string {
  return new Date().toLocaleDateString('en-CA')
}

export function shownNumber(value: number | null | undefined): string {
  return value == null ? 'not known' : String(value)
}

// Same name and carbs is one meal. With no name, the note stands in for it.
function sameAs({ name, note, carbs }: Meal): string {
  const plain = (text: string) => text.trim().toLowerCase()
  return JSON.stringify([plain(name) ? 'name' : 'note', plain(name) || plain(note), carbs])
}

// The three meals saved most in the 14 days up to `day`, newest first in a tie.
// Each is given as its newest record.
export function usualMeals(meals: Meal[], day: string): Meal[] {
  const from = new Date(`${day}T00:00:00Z`)
  from.setUTCDate(from.getUTCDate() - 13)
  const first = from.toISOString().slice(0, 10)
  const found = new Map<string, { meal: Meal; count: number }>()
  for (const meal of meals) {
    if (meal.date < first) continue
    const seen = found.get(sameAs(meal))
    if (!seen) found.set(sameAs(meal), { meal, count: 1 })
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
