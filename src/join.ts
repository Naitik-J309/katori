// Joins two copies of her data into one. Nothing calls it yet. The sugar unit she picked is a setting,
// not a saved item, and is not part of this.
import { type Food, isFood } from './low/foods'
import { isMeal, type Meal, markedList } from './meals'
import { canon, type Marks } from './records'

export type Copy = { meals: Meal[]; foods: Food[] }

// The newer change of one item. At the same time the delete wins; failing that, either way round picks
// the same one.
function newer<T extends Marks>(x: T, y: T): T {
  if (x.changed !== y.changed) return x.changed > y.changed ? x : y
  if (x.deleted !== y.deleted) return x.deleted ? x : y
  return canon(x) >= canon(y) ? x : y
}

// The newer change, plus the loser's sugar reading if the winner has none, so a change to something else
// does not drop it. This cannot tell "removed" from "never had": a removed reading comes back from a copy
// that still has it. Decide that before anything calls this.
function merge<T extends Marks & { sugar?: unknown }>(x: T, y: T): T {
  const won = newer(x, y)
  const { sugar } = won === x ? y : x
  return won.sugar === undefined && sugar !== undefined ? { ...won, sugar } : won
}

// ponytail: looks each item up by walking the list; index by id if thousands of items make it slow.
function joinList<T extends Marks>(a: T[], b: T[]): T[] {
  const out = [...a]
  // What only `b` has goes in before the item that follows it there, or at the end. From the back, so
  // that `following` is already known. This keeps each list's own order.
  let following: T | undefined
  for (const item of [...b].reverse()) {
    const at = out.findIndex((had) => had.id === item.id)
    if (at >= 0) out[at] = merge(out[at], item)
    else out.splice(following ? out.findIndex((had) => had.id === following?.id) : out.length, 0, item)
    following = item
  }
  return out
}

// Throws on damaged data, as reading it from the phone does, and on one id used twice.
function list<T extends Partial<Marks>>(value: unknown, ok: (item: Partial<T>) => boolean) {
  const items = markedList<T>(value, ok, 'a copy')
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new Error('one id twice')
  return items
}

function check(copy: unknown) {
  const { meals, foods } = (copy ?? {}) as Partial<Record<keyof Copy, unknown>>
  return { meals: list<Meal>(meals, isMeal), foods: list<Food>(foods, isFood) }
}

/** The newest change of every item in either copy, deleted ones included. Throws on damaged input. */
export function joinCopies(a: unknown, b: unknown): Copy {
  // Where the two lists do not settle the order, it comes from which one is taken first. That is picked
  // from what they hold, so either way round gives the same order.
  const [one, other] = [check(a), check(b)].sort((x, y) => (canon(x) < canon(y) ? -1 : 1))
  return { meals: joinList(one.meals, other.meals), foods: joinList(one.foods, other.foods) }
}
