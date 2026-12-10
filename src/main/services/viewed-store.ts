import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app } from 'electron'

// One file holds every commit that the reviewer viewed, for all reviews. A key names a file path and a commit, never a review or a change request,
// so a commit that was viewed in one review shows as viewed in every other review that holds it.
const file = (): string => join(app.getPath('userData'), 'viewed-commits.json')

async function load(): Promise<Set<string>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file(), 'utf8'))
    const list =
      typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { commits?: unknown }).commits)
        ? (parsed as { commits: unknown[] }).commits
        : []
    return new Set(list.filter((k): k is string => typeof k === 'string' && k.startsWith('commit:')))
  } catch {
    return new Set()
  }
}

// Writes go one at a time. Each one reads the file and writes it back, so two at once would lose a change.
let queue: Promise<unknown> = Promise.resolve()

/** The keys of every viewed commit. A read waits for the writes that are open. An unreadable file counts as empty. */
export async function readViewedCommits(): Promise<string[]> {
  await queue
  return [...(await load())]
}

/** Adds and removes commit marks. Only the changes are sent, so two windows or two reviews never overwrite each other's marks. */
export function changeViewedCommits(add: string[], remove: string[]): Promise<void> {
  const run = async (): Promise<void> => {
    const marks = await load()
    for (const key of remove) marks.delete(key)
    for (const key of add) if (key.startsWith('commit:')) marks.add(key)
    const target = file()
    await mkdir(join(target, '..'), { recursive: true })
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify({ schemaVersion: 1, commits: [...marks].sort() }), 'utf8')
    await rename(tmp, target)
  }
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}
