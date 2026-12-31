// The id, changed time and deleted mark that every saved meal and Low? food carries, so that two copies
// of her data can be joined. A deleted item stays stored and is only hidden.
export type Marks = { id: string; changed: number; deleted: boolean }

// All three, or none: data saved before the marks has none.
export function marksOk({ id, changed, deleted }: Partial<Marks>): boolean {
  if (id === undefined && changed === undefined && deleted === undefined) return true
  return typeof id === 'string' && id !== '' && Number.isFinite(changed) && typeof deleted === 'boolean'
}

// Always later than the change before it, even if the phone's clock was set back.
const stamp = (before = 0) => Math.max(Date.now(), before + 1)

export const newMarks = (): Marks => ({
  // Not randomUUID, which is missing outside https and localhost.
  id: Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join('-'),
  changed: stamp(),
  deleted: false,
})

/** The same data gives the same text, whatever order its keys are in. */
export const canon = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )

// FNV-1a, 64 bits.
function hash(text: string): string {
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++)
    h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return h.toString(36)
}

// Data saved before the marks gets an id made from what it holds, so the same old item gets the same
// id on every read and in every copy of the data. The number tells identical items apart.
export function withMarks<T extends Partial<Marks>>(list: T[]): (T & Marks)[] {
  const taken = new Set(list.map((item) => item.id))
  const next = new Map<string, number>()
  return list.map((item) => {
    if (item.id !== undefined) return item as T & Marks
    const base = `old-${hash(canon(item))}`
    let n = next.get(base) ?? 0
    while (taken.has(`${base}-${n}`)) n++
    next.set(base, n + 1)
    return { ...item, id: `${base}-${n}`, changed: 0, deleted: false }
  })
}

export const live = <T extends Partial<Marks>>(list: T[]) => list.filter((item) => !item.deleted)

const content = ({ id, changed, deleted, ...rest }: Partial<Marks>) => canon(rest)

// Puts `next` in the place of the item she was shown at `index`, deleted ones not counted, or marks it
// deleted when there is no `next`. `old` is that item; another one in its place is not touched.
export function changeItem<T extends Partial<Marks>>(all: T[], index: number, old: T, next?: T) {
  const item = live(all)[index]
  if (JSON.stringify(item) !== JSON.stringify(old)) throw new Error('item has moved')
  const at = all.indexOf(item)
  // Saved just as it was is no change, so it must not win over a real one made elsewhere.
  if (next && content(next) === content(item)) return
  const changed = stamp(item.changed)
  all[at] = next ? { ...next, id: item.id, changed, deleted: false } : { ...item, changed, deleted: true }
}

// Undo: the deleted item comes back where it was, as a newer change than the delete.
export function restoreItem<T extends Partial<Marks>>(all: T[], index: number, old: T) {
  const at = all.findIndex((item) => item.id === old.id)
  const back = { ...old, changed: stamp(all[at]?.changed ?? old.changed), deleted: false }
  if (at < 0) all.splice(index, 0, back)
  else all[at] = back
}
