// The rules of the review tools of the control interface: reading a diff, reading a file, listing files and threads, and building a draft comment.
// They are pure, so the unit tests cover them with no window.
import type { PendingComment } from './comments'
import type { FileObject, LevelName, LineObj } from './diff'
import type { Thread } from './provider'
import type { BuiltMr } from './review'

/** The levels have names for people. `code` is the Code only level of the Diff tab. */
export type LevelArg = 'code' | 'mechanical' | 'all'
export const LEVEL_OF: Record<LevelArg, LevelName> = { code: 'strict', mechanical: 'basic', all: 'raw' }

/** A diff longer than this is cut, with a note that says how much is left. A model reads a page at a time, so a huge diff helps nobody. */
export const MAX_DIFF_CHARS = 60_000
/** A file read gives at most this many lines. */
export const MAX_FILE_LINES = 1500

export interface FoundFile {
  mr: BuiltMr
  file: FileObject
}

/** Finds a changed file by its path (new or old). With more than one change that changes the path, the caller must say which one. */
export function findFile(mrs: BuiltMr[], path: string, mr?: string): FoundFile | { error: string } {
  if (mr !== undefined && !mrs.some((m) => m.key === mr))
    return { error: `No change ${mr} in the open review. The changes are: ${mrs.map((m) => m.key).join(', ')}.` }
  const hits: FoundFile[] = []
  for (const m of mrs) {
    if (mr !== undefined && m.key !== mr) continue
    const file = m.files.find((f) => f.path === path || f.oldPath === path)
    if (file) hits.push({ mr: m, file })
  }
  if (hits.length === 0) return { error: `No changed file ${path} in the open review. Call list_files to see the files.` }
  if (hits.length > 1) return { error: `${path} is in more than one change (${hits.map((h) => h.mr.key).join(', ')}). Say which one with mr.` }
  return hits[0]
}

/**
 * The diff of one file as text that a model can read and quote. Each line has its number in the new file and in the old file, then its mark.
 * An added line has no old number, and a removed line has no new number, so a comment can name the right line.
 */
export function formatDiff(file: FileObject, level: LevelArg): { text: string; truncated: boolean } {
  const head = [`File: ${file.path}${file.status === 'R' ? ` (renamed from ${file.oldPath})` : ''}  status: ${file.status}  level: ${level}`]
  if (file.binary) return { text: head[0] + '\nBinary file, no text diff.', truncated: false }
  if (file.generated) head.push('Generated file. The diff is left out.')
  const lv = file.levels[LEVEL_OF[level]]
  if (lv.hunks.length === 0) return { text: head.join('\n') + '\nNo changed lines at this level.', truncated: false }
  head.push(`+${lv.add} -${lv.del}`, 'NEW   OLD  | line', '-----------+-----')
  const out = [...head]
  let size = out.join('\n').length
  let shown = 0
  for (const [i, hunk] of lv.hunks.entries()) {
    const lines = [
      `@@ hunk ${i + 1} of ${lv.hunks.length} @@`,
      ...hunk.map((l) => `${String(l.n ?? '').padStart(5)} ${String(l.o ?? '').padStart(5)} | ${l.t}${l.x}`)
    ]
    const block = lines.join('\n')
    if (size + block.length > MAX_DIFF_CHARS && shown > 0) {
      out.push(`... ${lv.hunks.length - shown} more hunks left out because the diff is long. Use get_file with from and to to read a part.`)
      return { text: out.join('\n'), truncated: true }
    }
    out.push(block)
    size += block.length + 1
    shown++
  }
  return { text: out.join('\n'), truncated: false }
}

/** A part of the new file with line numbers. `from` and `to` are 1-based and inclusive. */
export function formatFile(file: FileObject, from = 1, to?: number): { text: string; from: number; to: number; total: number } | { error: string } {
  if (file.binary) return { error: `${file.path} is a binary file.` }
  if (!file.lines)
    return { error: file.status === 'D' ? `${file.path} was deleted, so it has no new text.` : `${file.path} is generated, so its text is left out.` }
  const total = file.lines.length
  const start = Math.max(1, Math.floor(from))
  const end = Math.min(total, Math.floor(to ?? start + MAX_FILE_LINES - 1), start + MAX_FILE_LINES - 1)
  if (start > total) return { error: `${file.path} has ${total} lines, so it has no line ${start}.` }
  if (to !== undefined && Math.floor(to) < start) return { error: `to (${Math.floor(to)}) is before from (${start}).` }
  const width = String(end).length
  const text = file.lines
    .slice(start - 1, end)
    .map((x, i) => `${String(start + i).padStart(width)} | ${x}`)
    .join('\n')
  return { text, from: start, to: end, total }
}

/** The line that the diff shows for a number, so a comment can sit on it. The new side shows added and unchanged lines. The old side shows removed and unchanged lines. */
export function findLine(file: FileObject, side: 'new' | 'old', line: number): LineObj | undefined {
  for (const h of file.levels.raw.hunks) {
    const hit = h.find((l) => (side === 'new' ? l.n === line && l.t !== '-' : l.o === line && l.t !== '+'))
    if (hit) return hit
  }
  return undefined
}

export interface FileRow {
  mr: string
  path: string
  status: string
  added: number
  removed: number
  viewed: boolean
  openThreads: number
  drafts: number
  generated: boolean
  binary: boolean
}

const threadPath = (t: Thread): string | null => t.position?.newPath ?? t.position?.oldPath ?? null

/** The changed files of the review with what the reviewer needs to pick the next one. */
export function listFiles(
  mrs: BuiltMr[],
  viewedIds: Set<string>,
  drafts: Record<string, PendingComment>,
  opts: { mr?: string; unviewedOnly?: boolean }
): FileRow[] {
  const rows: FileRow[] = []
  for (const m of mrs) {
    if (opts.mr !== undefined && m.key !== opts.mr) continue
    for (const f of m.files) {
      const viewed = viewedIds.has(`mr:${m.key}|${f.path}`)
      if (opts.unviewedOnly && viewed) continue
      rows.push({
        mr: m.key,
        path: f.path,
        status: f.status,
        added: f.levels.raw.add,
        removed: f.levels.raw.del,
        viewed,
        openThreads: m.snapshot.threads.filter((t) => !t.resolved && threadPath(t) === f.path).length,
        drafts: Object.values(drafts).filter((d) => d.mr === m.key && d.path === f.path).length,
        generated: f.generated,
        binary: f.binary
      })
    }
  }
  return rows
}

export interface ThreadRow {
  kind: 'thread' | 'draft'
  id: string
  mr: string
  path: string | null
  line: number | null
  side: 'new' | 'old' | null
  resolved?: boolean
  notes: { author: string; body: string; createdAt?: string }[]
}

/** The threads on the forge and the drafts of the reviewer, for one file or for the whole review. */
export function listThreads(
  mrs: BuiltMr[],
  drafts: Record<string, PendingComment>,
  opts: { mr?: string; path?: string; state?: 'open' | 'resolved' | 'all' }
): ThreadRow[] {
  const state = opts.state ?? 'open'
  const rows: ThreadRow[] = []
  for (const m of mrs) {
    if (opts.mr !== undefined && m.key !== opts.mr) continue
    for (const t of m.snapshot.threads) {
      if (state === 'open' && t.resolved) continue
      if (state === 'resolved' && !t.resolved) continue
      const path = threadPath(t)
      if (opts.path !== undefined && path !== opts.path) continue
      const newLine = t.position?.newLine ?? null
      rows.push({
        kind: 'thread',
        id: t.id,
        mr: m.key,
        path,
        line: newLine ?? t.position?.oldLine ?? null,
        side: newLine !== null ? 'new' : t.position?.oldLine != null ? 'old' : null,
        resolved: t.resolved,
        notes: t.notes.map((n) => ({ author: n.author, body: n.body, createdAt: n.createdAt }))
      })
    }
  }
  // Drafts are not on the forge yet, so they have no state. They show with the open threads and with `all`.
  if (state !== 'resolved') {
    for (const d of Object.values(drafts)) {
      if ((opts.mr !== undefined && d.mr !== opts.mr) || (opts.path !== undefined && d.path !== opts.path)) continue
      rows.push({
        kind: 'draft',
        id: d.id,
        mr: d.mr,
        path: d.path,
        line: d.newLine ?? d.oldLine,
        side: d.newLine !== null ? 'new' : d.oldLine !== null ? 'old' : null,
        notes: [{ author: 'you (draft, not posted)', body: d.body }]
      })
    }
  }
  return rows
}

export interface DraftInput {
  body: string
  path?: string
  line?: number
  side?: 'new' | 'old'
  mr?: string
}

/**
 * Builds a draft comment from the arguments of a tool. With no path it is a comment on the whole change. With a path and no line it is a comment on the file.
 * With a line it sits on that line of the new file, or of the old file with side `old`. The line must be one that the diff shows, as in the Diff tab.
 */
export function buildDraft(mrs: BuiltMr[], input: DraftInput, id: string, fallbackMr?: string): { draft: PendingComment } | { error: string } {
  const body = input.body.trim()
  if (body === '') return { error: 'The comment is empty.' }
  if (body.length > 65_000) return { error: 'The comment is too long. The limit is 65,000 characters.' }
  if (input.line !== undefined && !Number.isInteger(input.line)) return { error: 'The line must be a whole number.' }
  if (input.line !== undefined && input.line < 1) return { error: 'The line must be 1 or more.' }
  if (input.line !== undefined && input.path === undefined) return { error: 'A line needs a path.' }

  let mr: BuiltMr | undefined
  let file: FileObject | null = null
  if (input.path !== undefined) {
    const found = findFile(mrs, input.path, input.mr ?? fallbackMr)
    // The open file's change is only a hint. A path that is not in it may still be unique in the review.
    const found2 = 'error' in found && input.mr === undefined && fallbackMr !== undefined ? findFile(mrs, input.path) : found
    if ('error' in found2) return { error: found2.error }
    mr = found2.mr
    file = found2.file
  } else {
    const key = input.mr ?? (mrs.length === 1 ? mrs[0].key : undefined)
    mr = mrs.find((m) => m.key === key)
    if (!mr) return { error: `Say which change the comment is for with mr. The changes are: ${mrs.map((m) => m.key).join(', ')}.` }
  }
  if (mr.snapshot.info.state === 'merged' || mr.snapshot.info.state === 'closed')
    return { error: `${mr.key} is ${mr.snapshot.info.state}, so it takes no new comment.` }

  const side = input.side ?? 'new'
  const at = input.line !== undefined && file ? findLine(file, side, input.line) : undefined
  if (input.line !== undefined && file && !at) {
    return {
      error: `The diff of ${file.path} does not show ${side === 'new' ? 'line' : 'old line'} ${input.line}. Use get_diff and take a line number from its ${side === 'new' ? 'NEW' : 'OLD'} column.`
    }
  }
  return {
    draft: {
      id,
      mr: mr.key,
      diffRefs: mr.snapshot.info.diffRefs,
      path: file ? file.path : null,
      oldPath: file ? file.oldPath : null,
      // As in the Diff tab: an added line has no old number, a removed line has no new number, and an unchanged line has both.
      oldLine: at && at.t !== '+' ? at.o : null,
      newLine: at && at.t !== '-' ? at.n : null,
      body,
      view: 'mr'
    }
  }
}

export interface FileSelector {
  mr?: string
  paths?: string[]
  status?: string[]
  kinds?: string[]
  pathContains?: string
  all?: boolean
}

const STATUS_LETTER: Record<string, string> = { new: 'A', modified: 'M', deleted: 'D', renamed: 'R' }
const KIND_WORDS = ['code', 'tests', 'config', 'docs', 'images', 'binary']

/**
 * Picks files for a bulk tool. Every field that is given must match, so `status` and `kinds` together mean both. A selector with no field is refused,
 * unless `all` is true, so a forgotten argument never marks the whole review. A path that no file has is an error, so a typo is not lost.
 */
export function selectFiles(
  mrs: BuiltMr[],
  sel: FileSelector,
  kindOf: (path: string, binary: boolean) => string
): { mr: string; path: string }[] | { error: string } {
  const given = [sel.paths, sel.status, sel.kinds, sel.pathContains].some((x) => x !== undefined)
  if (!given && sel.all !== true) return { error: 'Say which files: paths, status, kinds, path_contains, or all:true for every file.' }
  const letters: string[] = []
  for (const s of sel.status ?? []) {
    if (!STATUS_LETTER[s]) return { error: `status ${JSON.stringify(s)} is not one of ${Object.keys(STATUS_LETTER).join(', ')}.` }
    letters.push(STATUS_LETTER[s])
  }
  for (const k of sel.kinds ?? []) if (!KIND_WORDS.includes(k)) return { error: `kinds ${JSON.stringify(k)} is not one of ${KIND_WORDS.join(', ')}.` }
  if (sel.mr !== undefined && !mrs.some((m) => m.key === sel.mr)) return { error: `No change ${sel.mr} in the open review.` }
  const out: { mr: string; path: string }[] = []
  for (const m of mrs) {
    if (sel.mr !== undefined && m.key !== sel.mr) continue
    for (const f of m.files) {
      if (sel.paths && !sel.paths.includes(f.path)) continue
      if (sel.status && !letters.includes(f.status)) continue
      if (sel.kinds && !sel.kinds.includes(kindOf(f.path, f.binary))) continue
      if (sel.pathContains && !f.path.toLowerCase().includes(sel.pathContains.toLowerCase())) continue
      out.push({ mr: m.key, path: f.path })
    }
  }
  const missing = (sel.paths ?? []).filter((p) => !out.some((o) => o.path === p))
  if (missing.length > 0) return { error: `No file ${missing.slice(0, 5).join(', ')} in the open review${sel.mr ? ` change ${sel.mr}` : ''}.` }
  return out
}
