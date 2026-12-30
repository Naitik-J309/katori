import type { Meal } from '../meals'

// How many days have a meal saved: in the 7 up to `day`, her own today, and in the 7 before those.
// Dates are stepped in UTC, so a clock change never adds or drops one.
export function daysSaved(meals: Meal[], day: string) {
  const dates = new Set(meals.map((meal) => meal.date))
  const count = (from: number) => {
    let found = 0
    for (let ago = from; ago < from + 7; ago++) {
      const date = new Date(`${day}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() - ago)
      if (dates.has(date.toISOString().slice(0, 10))) found++
    }
    return found
  }
  return { last: count(0), before: count(7) }
}
