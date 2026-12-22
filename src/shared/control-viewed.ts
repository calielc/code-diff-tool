// The rules of the viewed tools of the control interface. They are pure, so the unit tests cover them with no window.
import { commitKey } from './viewed-commits'

/** One changed file of the open review, with the commits that touched it. */
export interface ViewedFile {
  /** The id of the file in the Linear view, `mr:<change>|<path>`. */
  id: string
  mr: string
  path: string
  /** The path before a rename. A tool may name the file by it, as `get_diff` allows. */
  oldPath?: string
  /** The commits of the file, oldest first. `mark` is the id that the viewed mark uses. It differs from `sha` only for uncommitted work. */
  commits: { sha: string; mark: string }[]
}

export interface MarkEdit {
  add: string[]
  remove: string[]
  /** How many files the edit covers, for the answer to the caller. */
  files: number
}

export interface CommitRow {
  sha: string
  short: string
  /** From git, when it is known: the author date as ISO 8601, the author and the subject. */
  date?: string
  author?: string
  subject?: string
  files: number
  viewedFiles: number
  viewed: boolean
}

/** What git knows about a commit. */
export type CommitMeta = Record<string, { date: string; author: string; subject: string }>

export interface ChangeCommitList {
  mr: string
  commits: CommitRow[]
}

const MIN_PREFIX = 7

/** The commits of each change, oldest first, with how many of their files are viewed. `order` is the commits of each change in order. */
export function listCommits(
  files: ViewedFile[],
  order: Record<string, string[]>,
  marks: Set<string>,
  only?: string,
  meta: CommitMeta = {}
): ChangeCommitList[] {
  const out: ChangeCommitList[] = []
  for (const [mr, shas] of Object.entries(order)) {
    if (only !== undefined && mr !== only) continue
    const mine = files.filter((f) => f.mr === mr)
    out.push({
      mr,
      commits: shas.map((sha) => {
        const touched = mine.filter((f) => f.commits.some((c) => c.sha === sha))
        const done = touched.filter((f) => f.commits.filter((c) => c.sha === sha).every((c) => marks.has(commitKey(f.path, c.mark)))).length
        return { sha, short: sha.slice(0, 8), ...meta[sha], files: touched.length, viewedFiles: done, viewed: touched.length > 0 && done === touched.length }
      })
    })
  }
  return out
}

/** Finds the full commit hash for a hash or a prefix. A prefix must be at least 7 characters and match exactly one commit. */
export function resolveSha(input: string, order: Record<string, string[]>): { sha: string } | { error: string } {
  const want = input.trim().toLowerCase()
  if (want.length < MIN_PREFIX) return { error: `A commit needs at least ${MIN_PREFIX} characters of its hash.` }
  const found = new Set<string>()
  for (const shas of Object.values(order)) for (const sha of shas) if (sha.toLowerCase().startsWith(want)) found.add(sha)
  if (found.size === 0) return { error: `No commit of the open review starts with ${want}. Call list_commits to see them.` }
  if (found.size > 1) return { error: `More than one commit starts with ${want}. Use more characters.` }
  return { sha: [...found][0] }
}

/** The marks to add or remove for one commit, on every file of the review that the commit changed (or on the files of one change). */
export function commitEdit(files: ViewedFile[], sha: string, on: boolean, mr?: string): MarkEdit | { error: string } {
  const touched = files.filter((f) => (mr === undefined || f.mr === mr) && f.commits.some((c) => c.sha === sha))
  if (touched.length === 0)
    return { error: mr ? `The commit ${sha.slice(0, 8)} changed no file of ${mr}.` : `The commit ${sha.slice(0, 8)} changed no file of the review.` }
  const keys = touched.flatMap((f) => f.commits.filter((c) => c.sha === sha).map((c) => commitKey(f.path, c.mark)))
  return { add: on ? keys : [], remove: on ? [] : keys, files: touched.length }
}

/** The marks to add or remove for one file. A file with commits gets a mark on each commit. A file with none gets a mark on itself. */
export function fileEdit(files: ViewedFile[], path: string, on: boolean, mr?: string): MarkEdit | { error: string } {
  const hits = files.filter((f) => (f.path === path || f.oldPath === path) && (mr === undefined || f.mr === mr))
  if (hits.length === 0) return { error: `No file ${path} in the open review.` }
  if (hits.length > 1) return { error: `${path} is in more than one change (${hits.map((f) => f.mr).join(', ')}). Say which one with mr.` }
  const f = hits[0]
  const keys = f.commits.length > 0 ? f.commits.map((c) => commitKey(f.path, c.mark)) : [f.id]
  return { add: on ? keys : [], remove: on ? [] : keys, files: 1 }
}

/** The path of an open file from its Linear id, `mr:<change>|<path>`. Null when the id is not of that form. */
export function parseFileId(id: string | null): { mr: string; path: string } | null {
  if (!id || !id.startsWith('mr:')) return null
  const bar = id.indexOf('|')
  return bar < 0 ? null : { mr: id.slice(3, bar), path: id.slice(bar + 1) }
}

/** A day or a time from a tool. A day such as 2026-12-01 means the start of that day on this computer, so `before` that day takes the days before it. */
export function parseWhen(text: string): number | { error: string } {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  const ms = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(text)
  if (Number.isNaN(ms)) return { error: `${text} is not a date. Use a day such as 2026-12-01, or a time such as 2026-12-01T09:30:00Z.` }
  return ms
}

export interface CommitWhen {
  sha: string
  /** ISO 8601. */
  date: string
  uncommitted?: boolean
}

/**
 * The commits in a range of time: dated before `before` (not including it) and, when given, at or after `after`. The snapshot of uncommitted work is never in it,
 * because it is not a commit and it has no date that means anything.
 */
export function commitsInRange(commits: CommitWhen[], range: { before?: string; after?: string }): string[] | { error: string } {
  if (range.before === undefined && range.after === undefined) return { error: 'Give before, after, or both.' }
  const before = range.before === undefined ? Infinity : parseWhen(range.before)
  const after = range.after === undefined ? -Infinity : parseWhen(range.after)
  if (typeof before === 'object') return before
  if (typeof after === 'object') return after
  if (after >= before) return { error: 'after must be earlier than before.' }
  return commits.filter((c) => !c.uncommitted && Date.parse(c.date) < before && Date.parse(c.date) >= after).map((c) => c.sha)
}

/** One edit for many commits. A mark that two commits share is listed once. */
export function commitsEdit(files: ViewedFile[], shas: string[], on: boolean, mr?: string): MarkEdit {
  const keys = new Set<string>()
  const touched = new Set<string>()
  for (const sha of shas) {
    for (const f of files) {
      if ((mr !== undefined && f.mr !== mr) || !f.commits.some((c) => c.sha === sha)) continue
      touched.add(f.id)
      for (const c of f.commits) if (c.sha === sha) keys.add(commitKey(f.path, c.mark))
    }
  }
  return { add: on ? [...keys] : [], remove: on ? [] : [...keys], files: touched.size }
}

/** One edit for many files, each named by its change and path. A file that the review does not hold is skipped, and the caller checks that first. */
export function filesEdit(files: ViewedFile[], picks: { mr: string; path: string }[], on: boolean): MarkEdit {
  const add = new Set<string>()
  const remove = new Set<string>()
  let count = 0
  for (const p of picks) {
    const edit = fileEdit(files, p.path, on, p.mr)
    if ('error' in edit) continue
    count++
    edit.add.forEach((k) => add.add(k))
    edit.remove.forEach((k) => remove.add(k))
  }
  return { add: [...add], remove: [...remove], files: count }
}
