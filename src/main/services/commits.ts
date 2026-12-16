import type { FileObject } from '@shared/diff'
import type { ChangeCommits, CommitInfo } from '@shared/commits'
import type { Result } from '@shared/types'
import { holdsUncommitted } from '@shared/local'
import { blobsChanged, commitFiles, commitList, mergeBase, parentOf } from '../clients/git'
import { buildFiles } from '../diff/mr-files'
import { sessionOf } from './session'

const SHA_RE = /^[0-9a-f]{40}$/

/** The folder of the clone of a change, and the commits it adds: after the merge base, up to its head. */
async function rangeOf(slug: string, mrKey: string): Promise<Result<{ dir: string; base: string; head: string; uncommitted: boolean }>> {
  const s = sessionOf(slug)
  const mr = s?.result.mrs.find((m) => m.key === mrKey)
  const clone = s?.cloneOf.get(mrKey)
  if (!s || !mr || !clone) return { ok: false, error: 'This change has no local clone, so its commits cannot be read.' }
  const { base, head } = mr.snapshot.info.diffRefs
  try {
    return {
      ok: true,
      value: { dir: clone.dir, base: (await mergeBase(clone.dir, base, head)) ?? base, head, uncommitted: holdsUncommitted(mr.snapshot.info.sourceBranch) }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The commits of a change that touch a file, oldest first. */
export async function commitsOfFile(slug: string, mrKey: string, path: string, oldPath: string, upTo?: string): Promise<Result<CommitInfo[]>> {
  const range = await rangeOf(slug, mrKey)
  if (!range.ok) return range
  try {
    const rows = await commitList(range.value.dir, range.value.base, upTo ?? range.value.head, [...new Set([path, oldPath])])
    // The head of a local change with uncommitted work is a snapshot, not a commit. Its viewed mark is the hash of the file, so the mark ends when the file changes.
    const blobs = range.value.uncommitted && rows.some((r) => r.sha === range.value.head) ? await blobsChanged(range.value.dir, range.value.head) : {}
    return {
      ok: true,
      value: rows.map((r) => {
        const snapshot = range.value.uncommitted && r.sha === range.value.head
        return { ...r, short: r.sha.slice(0, 7), ...(snapshot ? { uncommitted: true, mark: blobs[path] ?? blobs[oldPath] ?? r.sha } : {}) }
      })
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** All the commits of a change, oldest first, with their author, date and subject. The snapshot of uncommitted work is marked, because it is not a real commit. */
export async function commitsOfChange(slug: string, mrKey: string): Promise<Result<CommitInfo[]>> {
  const range = await rangeOf(slug, mrKey)
  if (!range.ok) return range
  try {
    const rows = await commitList(range.value.dir, range.value.base, range.value.head)
    return {
      ok: true,
      value: rows.map((r) => ({ ...r, short: r.sha.slice(0, 7), ...(range.value.uncommitted && r.sha === range.value.head ? { uncommitted: true } : {}) }))
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The commits of a change, and for each file the commits that touch it. One read of the history serves all the files. */
export async function commitsByFile(slug: string, mrKey: string): Promise<Result<ChangeCommits>> {
  const range = await rangeOf(slug, mrKey)
  if (!range.ok) return range
  try {
    const value: ChangeCommits = await commitFiles(range.value.dir, range.value.base, range.value.head)
    if (range.value.uncommitted) value.uncommitted = { sha: range.value.head, blobs: await blobsChanged(range.value.dir, range.value.head) }
    return { ok: true, value }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** One file as one commit changed it: the diff of the commit against its first parent, with the three levels. With `from`, the diff of the file from that commit to `sha` instead. */
export async function fileAtCommit(slug: string, mrKey: string, sha: string, path: string, oldPath: string, from?: string): Promise<Result<FileObject>> {
  if (!SHA_RE.test(sha)) return { ok: false, error: 'Not a commit id.' }
  const range = await rangeOf(slug, mrKey)
  if (!range.ok) return range
  try {
    // Only a commit of this change can be read
    const all = await commitList(range.value.dir, range.value.base, range.value.head)
    if (!all.some((c) => c.sha === sha)) return { ok: false, error: 'That commit is not part of this change.' }
    if (from && (!SHA_RE.test(from) || !all.some((c) => c.sha === from))) return { ok: false, error: 'That commit is not part of this change.' }
    const parent = from ?? (await parentOf(range.value.dir, sha))
    if (!parent) return { ok: false, error: 'That is the first commit of the repository, so it has no parent to compare with.' }
    const files = await buildFiles(range.value.dir, parent, sha, new Map(), undefined, new Set([path, oldPath]))
    const file = files.find((f) => f.path === path || f.oldPath === oldPath || f.path === oldPath)
    return file ? { ok: true, value: file } : { ok: false, error: 'That commit does not change this file.' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
