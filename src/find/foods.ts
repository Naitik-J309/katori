export type Source = { source: string; page: string; how: string }
export type Portion = {
  name: string
  grams: number | null
  carbs: number | null
  calories: number | null
  printed: boolean
}
export type Food = {
  id: string
  name: string
  other_names: string[]
  unit: 'g' | 'ml'
  tag: 'Measured' | 'Label' | 'Estimate'
  carbs_100g: number | null
  kcal_100g: number | null
  missing: string[]
  portions: Portion[]
  sources: { carbs: Source | null; calories: Source | null }
  count_by_portion: boolean
  look: string[]
}
export type FoodList = { credits: Record<string, string>; foods: Food[] }
export type Measure = { label: string; carbs: number | null; calories: number | null }
export type Found = { name: string; carbs: number; calories: number | null; note: string }

const fold = (text: string) => text.trim().toLowerCase()

export function searchFoods(foods: Food[], query: string): Food[] {
  const wanted = fold(query)
  if (!wanted) return []
  return foods.filter((food) => [food.name, ...food.other_names].some((n) => fold(n).includes(wanted)))
}

export const amountStep = (amount: number, direction: 1 | -1) => Math.max(0.5, amount + direction * 0.5)

export const amountText = (amount: number) =>
  amount % 1 === 0 ? String(amount) : `${Math.floor(amount) || ''}½`

/** What she can count in. A portion's numbers are used as given, never worked out from its weight. */
export function measuresFor(food: Food): Measure[] {
  const portions = food.portions.map((p) => ({ label: p.name, carbs: p.carbs, calories: p.calories }))
  if (food.count_by_portion) return portions
  return [...portions, { label: `100 ${food.unit}`, carbs: food.carbs_100g, calories: food.kcal_100g }]
}

const times = (value: number | null, amount: number) => (value === null ? null : Math.round(value * amount))

export const totals = (measure: Measure | undefined, amount: number) => ({
  carbs: times(measure?.carbs ?? null, amount),
  calories: times(measure?.calories ?? null, amount),
})

export const formatCarbs = (carbs: number | null) => (carbs === null ? 'not known' : `about ${carbs} g`)
export const formatCalories = (calories: number | null) =>
  calories === null ? 'not known' : `about ${calories} calories`

export function toResult(food: Food, measure: Measure | undefined, amount: number): Found | null {
  const { carbs, calories } = totals(measure, amount)
  if (!measure || carbs === null) return null
  return { name: food.name, carbs, calories, note: `${amount} × ${measure.label}, ${food.tag}` }
}

export function ownResult(name: string, carbsText: string): Found | null {
  const carbs = Number(carbsText)
  if (!name.trim() || !carbsText.trim() || !Number.isFinite(carbs) || carbs < 0) return null
  return { name: name.trim(), carbs, calories: null, note: 'Carbs typed in' }
}

export function sourceLines(list: FoodList, food: Food): string[] {
  const credit = (s: Source | null) =>
    s ? [list.credits[s.source] ?? s.source, s.page].filter(Boolean).join(', ') : 'not known'
  const carbs = credit(food.sources.carbs)
  const calories = credit(food.sources.calories)
  return carbs === calories
    ? [`Source: ${carbs}`]
    : [`Carbs source: ${carbs}`, `Calories source: ${calories}`]
}
