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
  tag: 'Measured' | 'Label' | 'Estimate' | null
  carbs_100g: number | null
  kcal_100g: number | null
  missing: string[]
  portions: Portion[]
  sources: { carbs: Source | null; calories: Source | null }
  count_by_portion: boolean
  look: string[]
  /** Where the portion's numbers are from, when the two sources above are empty. */
  portion_source?: Source | null
  /** "in-…" or "sg-…" */
  region?: string
  /** The id of the home version this one belongs to. */
  same_food?: string | null
}
export type FoodList = { count: number; credits: Record<string, string>; foods: Food[] }
export type Measure = { label: string; carbs: number | null; calories: number | null }
export type Found = { name: string; carbs: number; calories: number | null; note: string }
// A dish in a meal of several. `typed` is what she put in for carbs that were not known.
export type Dish = Omit<Found, 'carbs'> & { carbs: number | null; id: number; typed?: string }
export type Picked = Omit<Dish, 'id' | 'typed'>

const fold = (text: string) => text.trim().toLowerCase()

const namesOf = (food: Food) => [food.name, ...food.other_names].map(fold)

// Indian before Singapore; a food with no region sits between.
const place = (food: Food) => (food.region?.startsWith('in-') ? 0 : food.region?.startsWith('sg-') ? 2 : 1)

/**
 * Every word she types must be in one of a food's names, in any order. A linked pair stays together,
 * home food first, where the better match of the two would be, even when only one matches.
 */
export function searchFoods(foods: Food[], query: string): Food[] {
  const words = fold(query)
    .split(/[\s,()]+/)
    .filter(Boolean)
  if (!words.length) return []
  const starts = (food: Food) => (namesOf(food).some((n) => words.some((w) => n.startsWith(w))) ? 0 : 1)
  const byName = (a: Food, b: Food) => a.name.localeCompare(b.name)
  const matches = foods
    .filter((food) => words.every((w) => namesOf(food).some((n) => n.includes(w))))
    .sort((a, b) => starts(a) - starts(b) || place(a) - place(b) || byName(a, b))
  const byId = new Map(foods.map((food) => [food.id, food]))
  const home = (food: Food) => (food.same_food && byId.get(food.same_food)) || food
  // A Set keeps the order, so the better match of a pair sets its place.
  return [...new Set(matches.map(home))].flatMap((first) => [
    first,
    ...foods.filter((food) => food !== first && home(food) === first).sort(byName),
  ])
}

export const amountStep = (amount: number, direction: 1 | -1) => Math.max(0.5, amount + direction * 0.5)

export const amountText = (amount: number) =>
  amount % 1 === 0 ? String(amount) : `${Math.floor(amount) || ''}½`

// A portion is named "1 bowl", "¾ bowl", "6 pieces", "100 g", a bare count such as "2", or a word.
const bare = (name: string) => /^\d+$/.test(name)
const pieces = (count: number) => `${amountText(count)} ${count < 2 ? 'piece' : 'pieces'}`

export const measureLabel = (name: string) => (bare(name) ? pieces(Number(name)) : name)

/** A portion with how many of it: "1½ bowl", "1½ × ¾ bowl", "3 pieces". */
export function amountOf(name: string, amount: number) {
  if (bare(name)) return pieces(Number(name) * amount)
  if (name.startsWith('1 ')) return `${amountText(amount)} ${name.slice(2)}`
  if (/^([\d¼½¾⅓⅔]|half\b)/.test(name)) return amount === 1 ? name : `${amountText(amount)} × ${name}`
  return `${amountText(amount)} ${name}`
}

// Saved as "1.5 × bowl": App looks for the tag after the "×" when she changes the carbs.
const noted = (name: string) => (bare(name) && name !== '1' ? `${name} pieces` : name.replace(/^1( |$)/, ''))

/** What she can count in. A portion's numbers are used as given, never worked out from its weight. */
export function measuresFor(food: Food): Measure[] {
  const portions = food.portions.map((p) => ({ label: p.name, carbs: p.carbs, calories: p.calories }))
  const hundred = `100 ${food.unit}`
  if (food.count_by_portion || portions.some((p) => p.label === hundred)) return portions
  return [...portions, { label: hundred, carbs: food.carbs_100g, calories: food.kcal_100g }]
}

const times = (value: number | null, amount: number) => (value === null ? null : Math.round(value * amount))

// Carbs under 1 g are not rounded, so a trace never reads or saves as 0.
function grams(value: number | null, amount: number) {
  const exact = (value ?? 0) * amount
  return exact > 0 && exact < 1 ? Number(exact.toPrecision(2)) : times(value, amount)
}

export const totals = (measure: Measure | undefined, amount: number) => ({
  carbs: grams(measure?.carbs ?? null, amount),
  calories: times(measure?.calories ?? null, amount),
})

export function formatCarbs(carbs: number | null) {
  if (carbs === null) return 'not known'
  return carbs > 0 && carbs < 1 ? 'less than 1 g' : `about ${carbs} g`
}
export const formatCalories = (calories: number | null) =>
  calories === null ? 'not known' : `about ${calories} calories`

export function toDish(food: Food, measure: Measure | undefined, amount: number): Picked | null {
  if (!measure) return null
  // "piece" for a bare "1"
  const what = noted(measure.label) || 'piece'
  const note = [`${amount} × ${what}`, food.tag].filter(Boolean).join(', ')
  return { name: food.name, ...totals(measure, amount), note }
}

export function toResult(food: Food, measure: Measure | undefined, amount: number): Found | null {
  const dish = toDish(food, measure, amount)
  return dish && dish.carbs !== null ? { ...dish, carbs: dish.carbs } : null
}

// Her number for a dish stands for its carbs; the source word and calories no longer go with it.
export function filled(dish: Dish): Dish {
  const carbs = Number(dish.typed)
  if (!dish.typed?.trim() || !Number.isFinite(carbs) || carbs < 0) return dish
  return { ...dish, carbs, calories: null, note: 'Carbs typed in' }
}

// Without the float noise of adding, so 0.1 and 0.2 make 0.3.
const sum = (values: number[]) => Number(values.reduce((a, b) => a + b, 0).toPrecision(12))

/**
 * Several dishes as one meal. `total` is what the known dishes add up to; `carbs` is that only when
 * every dish is known, so a part is never saved as the whole.
 */
export function mealOf(dishes: Dish[]) {
  const all = dishes.map(filled)
  const carbs = all.flatMap((d) => (d.carbs === null ? [] : [d.carbs]))
  const calories = all.flatMap((d) => (d.calories === null ? [] : [d.calories]))
  const leftOut = all.filter((d) => d.carbs === null).map((d) => d.name)
  const total = carbs.length ? sum(carbs) : null
  return {
    name: all.map((d) => d.name).join(' + '),
    note: all.length === 1 ? all[0].note : all.map((d) => `${d.name}: ${d.note}`).join('; '),
    carbs: leftOut.length ? null : total,
    calories: calories.length === all.length ? sum(calories) : null,
    total,
    leftOut,
  }
}

export function ownResult(name: string, carbsText: string): Found | null {
  const carbs = Number(carbsText)
  if (!name.trim() || !carbsText.trim() || !Number.isFinite(carbs) || carbs < 0) return null
  return { name: name.trim(), carbs, calories: null, note: 'Carbs typed in' }
}

export function sourceLines(list: FoodList, food: Food): string[] {
  const credit = (own: Source | null) => {
    const s = own ?? food.portion_source
    return s ? [list.credits[s.source] ?? s.source, s.page].filter(Boolean).join(', ') : 'not known'
  }
  const carbs = credit(food.sources.carbs)
  const calories = credit(food.sources.calories)
  return carbs === calories
    ? [`Source: ${carbs}`]
    : [`Carbs source: ${carbs}`, `Calories source: ${calories}`]
}
