// Viewed marks are kept for each commit, and a commit mark holds only the path of the file and the commit. It does not name a review or a change request,
// so a commit that was viewed in one review shows as viewed in every review that holds it. A file counts as viewed when every commit that changed it is viewed.

/** What the app knows about one file of a change: the commits that changed it, the change's commits in order, and the fingerprint of its diff. */
export interface FileCommits {
  /** The path of the file in the new tree. It is part of every commit mark of the file. */
  path: string
  /** The commits of the change that touch the file, oldest first. */
  shas: string[]
  /** All the commits of the change, oldest first. */
  order: string[]
  /** The fingerprint of the diff of the file now. */
  fp: string
}

const COMMIT_PREFIX = 'commit:'

/** The key of a commit mark: the file path and the commit, with no review and no change request in it. */
export const commitKey = (path: string, sha: string): string => `${COMMIT_PREFIX}${path}@${sha}`

/** True for a commit mark. Any other key is a mark on a whole file of one review. */
export const isCommitMark = (key: string): boolean => key.startsWith(COMMIT_PREFIX)

const OLD_COMMIT_MARK = /^mr:[^|]*\|(.*)@([0-9a-f]{40})$/

/** The commit marks of an older version named the change request, `mr:<change>|<path>@<sha>`. They become `commit:<path>@<sha>`. Other keys stay. */
export function upgradeCommitMarks(marks: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const key of marks) {
    const old = OLD_COMMIT_MARK.exec(key)
    out.add(old ? commitKey(old[1], old[2]) : key)
  }
  return out
}

const hasCommits = (info: FileCommits | undefined): info is FileCommits => !!info && info.shas.length > 0

/** The marks that the screens read: the marks as stored, plus every file whose commits are all viewed. */
export function deriveViewed(marks: Set<string>, files: Map<string, FileCommits>): Set<string> {
  const out = new Set(marks)
  for (const [id, info] of files) if (hasCommits(info) && info.shas.every((sha) => marks.has(commitKey(info.path, sha)))) out.add(id)
  return out
}

/**
 * The marks to store after a change of the marks that the screens read. A file that was added is stored as the marks of its commits,
 * and a file that was removed loses its commit marks. A file with no known commits, and a key that is not a file, are stored as they are.
 */
export function applyViewedChange(marks: Set<string>, before: Set<string>, after: Set<string>, files: Map<string, FileCommits>): Set<string> {
  const next = new Set(marks)
  for (const key of after) {
    if (before.has(key)) continue
    const info = files.get(key)
    if (hasCommits(info)) for (const sha of info.shas) next.add(commitKey(info.path, sha))
    else next.add(key)
  }
  for (const key of before) {
    if (after.has(key)) continue
    next.delete(key)
    const info = files.get(key)
    if (info) for (const sha of info.shas) next.delete(commitKey(info.path, sha))
  }
  return next
}

/**
 * Marks from before the commit model are a mark on the whole file. Each one becomes the marks of its commits.
 * A file that changed since it was marked (its fingerprint differs) keeps only the commits up to the head that the reviewer had seen.
 * Marks of files with no known commits stay as they are. `stale` counts the files that changed.
 */
export function migrateLegacy(
  marks: Set<string>,
  files: Map<string, FileCommits>,
  known: Record<string, { fp: string; head: string }>
): { marks: Set<string>; stale: number; changed: boolean } {
  const next = new Set(marks)
  let stale = 0
  let changed = false
  for (const id of marks) {
    const info = files.get(id)
    if (isCommitMark(id) || !hasCommits(info)) continue
    const seen = known[id]
    const moved = !!seen && seen.fp !== info.fp
    let keep = info.shas
    if (moved) {
      const at = info.order.indexOf(seen.head)
      keep = at < 0 ? [] : info.shas.filter((sha) => info.order.indexOf(sha) <= at)
      stale++
    }
    next.delete(id)
    for (const sha of keep) next.add(commitKey(info.path, sha))
    changed = true
  }
  return { marks: next, stale, changed }
}
