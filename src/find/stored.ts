// Her food list, kept on the phone so that Find a dish works offline. The cache's name does not start
// with "katori-", which an app update deletes (vite.config.ts, src/update.ts).
import type { FoodList } from './foods'

const CACHE = 'food-list'
const PATH = '/food-list.json'

type Check = (value: unknown) => boolean

const object: Check = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const text: Check = (v) => typeof v === 'string'
const flag: Check = (v) => typeof v === 'boolean'
const number: Check = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0)
// Food cannot hold more than its own weight in carbs.
const per100: Check = (v) => number(v) && (v === null || (v as number) <= 100)
const oneOf =
  (...known: unknown[]): Check =>
  (v) =>
    known.includes(v)
const maybe =
  (check: Check): Check =>
  (v) =>
    v === undefined || v === null || check(v)
const each =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check)
const shape =
  (checks: Record<string, Check>): Check =>
  (v) =>
    object(v) && Object.entries(checks).every(([key, check]) => check((v as Record<string, unknown>)[key]))

const source: Check = (v) => v === null || shape({ source: text, page: text })(v)

// What the screens of src/find/ read.
const food = shape({
  id: text,
  name: text,
  other_names: each(text),
  unit: oneOf('g', 'ml'),
  tag: oneOf(null, 'Measured', 'Label', 'Estimate'),
  carbs_100g: per100,
  kcal_100g: number,
  portions: each(shape({ name: text, carbs: number, calories: number })),
  sources: shape({ carbs: source, calories: source }),
  count_by_portion: flag,
  look: each(text),
  portion_source: maybe(source),
  region: maybe(text),
  same_food: maybe(text),
})
const whole = shape({
  credits: (v) => object(v) && Object.values(v as object).every(text),
  foods: each(food),
})

/** Gives the list back, or throws when it is not a whole, usable food list. */
export function checkList(list: unknown): FoodList {
  if (whole(list)) {
    const { count, foods } = list as FoodList
    // An empty list is taken to be a broken one, so it never replaces a good one.
    // `count` is how many foods the file says it holds, so a list that lost some is refused.
    if (foods.length && count === foods.length && new Set(foods.map((f) => f.id)).size === foods.length)
      return list as FoodList
  }
  throw new Error('not a whole food list')
}

/**
 * Stores a new list in place of the old one. Throws, and keeps the old one, when it cannot, or when the
 * new one has less than half as many foods.
 */
export async function keepList(list: unknown): Promise<void> {
  const next = checkList(list)
  // A kept list that cannot be read is of no use, so any whole list may replace it.
  const kept = await storedList().catch(() => null)
  if (kept && next.count < kept.count / 2) throw new Error('much shorter than the kept food list')
  const body = JSON.stringify(next)
  const cache = await caches.open(CACHE)
  // One put replaces the old list whole, or not at all.
  await cache.put(PATH, new Response(body, { headers: { 'content-type': 'application/json' } }))
}

/** The list kept on the phone, or null when there is none. Throws when there is one that cannot be read. */
export async function storedList(): Promise<FoodList | null> {
  // Not there outside https and localhost, where nothing can have been stored.
  if (!('caches' in globalThis)) return null
  const hit = await caches.match(PATH, { cacheName: CACHE })
  return hit ? checkList(await hit.json()) : null
}

export async function removeStoredList(): Promise<void> {
  // Not there outside https and localhost, where nothing can have been stored.
  if ('caches' in globalThis) await caches.delete(CACHE)
}
