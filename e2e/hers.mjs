// What she has in a stored list: not the deleted items, and not the id, time and mark of each
// (src/records.ts, tested in src/records.test.ts). Throws on marks that are broken, so that
// stripping them hides nothing.
export const hers = (list) => {
  const marked = list.filter((item) => 'id' in item || 'changed' in item || 'deleted' in item)
  const whole = ({ id, changed, deleted }) =>
    typeof id === 'string' && id !== '' && Number.isFinite(changed) && typeof deleted === 'boolean'
  if (!marked.every(whole)) throw new Error('an item with broken marks')
  if (marked.length && marked.length < list.length) throw new Error('marked and unmarked items together')
  if (new Set(marked.map((item) => item.id)).size < marked.length) throw new Error('two items with one id')
  return list.filter((item) => !item.deleted).map(({ id, changed, deleted, ...item }) => item)
}
