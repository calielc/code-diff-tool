import { api } from './api'

// The viewed commits of every review, read once when the window opens from the central file in the data folder of the app.
// A change goes to the file as an added and removed list, so the file never needs the whole set again.
let cache: string[] = []

export async function loadViewedCommits(): Promise<void> {
  try {
    cache = await api.viewed.get()
  } catch {
    cache = []
  }
}

/** The commit marks of the central file, as the window last knew them. */
export const savedCommitMarks = (): string[] => cache

/** Writes what changed between the marks that the file holds and the marks now. Returns the marks that the file holds now. */
export function saveCommitMarks(now: Set<string>): void {
  const before = new Set(cache)
  const add = [...now].filter((k) => !before.has(k))
  const remove = cache.filter((k) => !now.has(k))
  if (add.length === 0 && remove.length === 0) return
  cache = [...now]
  void api.viewed.change(add, remove).catch(() => undefined)
}
