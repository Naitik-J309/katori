// What she has in a stored list: not the deleted items, and not the id, time and mark of each
// (src/records.ts, tested in src/records.test.ts).
export const hers = (list) =>
  list.filter((item) => !item.deleted).map(({ id, changed, deleted, ...item }) => item)
