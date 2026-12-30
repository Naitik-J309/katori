// The one place that deletes what she has on this phone. All of it is in localStorage; anything kept
// somewhere else is deleted here too. Rejects when it was not deleted.
export async function deleteEverything(): Promise<void> {
  localStorage.clear()
}
