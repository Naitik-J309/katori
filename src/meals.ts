// An unknown number is null, never 0.
export type Meal = {
  name: string
  carbs: number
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
