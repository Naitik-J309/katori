import { removeStoredList } from '../find/stored'

// The one place that deletes what she has on this phone: the food list in Cache Storage, then
// localStorage. Rejects when it was not deleted.
export async function deleteEverything(): Promise<void> {
  await removeStoredList()
  localStorage.clear()
}
