// The rules of the tools that find, open, create and add to reviews. They are pure, so the unit tests cover them with no window.
import { localChangeLine, parseChangeUrl, parseLocalChange, type ChangeRef } from './provider'
import { parseIssueKey } from './review'

export interface ReviewRef {
  slug: string
  id: string
  title: string | null
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')
const listOf = (reviews: ReviewRef[]): string => reviews.map((r) => r.id).join(', ') || 'none'

/**
 * Finds a review from what a person says. The folder name or the ID match exactly, ignoring capitals. Anything else matches when it is part of one ID or one title,
 * and it must name one review only. A wrong or unclear name gives the list of reviews, so the caller can pick.
 */
export function findReview(reviews: ReviewRef[], text: string): ReviewRef | { error: string } {
  const want = norm(text)
  if (want === '') return { error: `Say which review. The reviews are: ${listOf(reviews)}.` }
  const exact = reviews.filter((r) => r.slug === text.trim() || norm(r.id) === want)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return { error: `More than one review is named ${text}. Use the folder name (slug). The reviews are: ${listOf(reviews)}.` }
  const part = reviews.filter((r) => norm(r.id).includes(want) || norm(r.title ?? '').includes(want))
  if (part.length === 1) return part[0]
  if (part.length > 1) return { error: `${text} fits more than one review: ${listOf(part)}. Be more exact.` }
  return { error: `No review named ${text}. The reviews are: ${listOf(reviews)}.` }
}

export interface LocalChangeArg {
  folder: string
  branch?: string
  base?: string
  uncommitted?: boolean
}

const BRANCH_RE = /^[^\s?#]+$/

/** Reads the list of local changes of a tool call. */
export function readLocalChanges(value: unknown): LocalChangeArg[] | { error: string } {
  if (value === undefined) return []
  if (!Array.isArray(value)) return { error: 'local_changes must be a list.' }
  const out: LocalChangeArg[] = []
  for (const [i, item] of value.entries()) {
    const at = `local_changes[${i}]`
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return { error: `${at} must be an object with a folder.` }
    const o = item as Record<string, unknown>
    for (const key of Object.keys(o)) if (!['folder', 'branch', 'base', 'uncommitted'].includes(key)) return { error: `${at} has an unknown field: ${key}.` }
    if (typeof o['folder'] !== 'string' || o['folder'].trim() === '') return { error: `${at} needs a folder.` }
    for (const key of ['branch', 'base'] as const) if (o[key] !== undefined && typeof o[key] !== 'string') return { error: `${at}.${key} must be a string.` }
    if (o['uncommitted'] !== undefined && typeof o['uncommitted'] !== 'boolean') return { error: `${at}.uncommitted must be true or false.` }
    out.push({
      folder: o['folder'].trim(),
      ...(typeof o['branch'] === 'string' && o['branch'].trim() ? { branch: o['branch'].trim() } : {}),
      ...(typeof o['base'] === 'string' && o['base'].trim() ? { base: o['base'].trim() } : {}),
      ...(o['uncommitted'] === true ? { uncommitted: true } : {})
    })
  }
  return out
}

/** Reads a list of strings of a tool call. */
export function readStrings(value: unknown, name: string): string[] | { error: string } {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return { error: `${name} must be a list of strings.` }
  return (value as string[]).map((v) => v.trim()).filter(Boolean)
}

/**
 * The text of the change box of the app: one change request URL or one local change on each line. The app reads the same text from the form,
 * so a tool and a person add changes the same way. A local change must come back unchanged when the app reads it, or it is refused here.
 */
export function composeChanges(urls: string[], locals: LocalChangeArg[]): { text: string; count: number } | { error: string } {
  const lines: string[] = []
  for (const url of urls) {
    if (!parseChangeUrl(url)) return { error: `${url} is not the address of a GitLab merge request or a GitHub pull request.` }
    lines.push(url)
  }
  for (const l of locals) {
    if (/[\r\n#]/.test(l.folder) || l.folder.endsWith('?wip'))
      return { error: `The folder ${JSON.stringify(l.folder)} cannot be used: a folder name cannot have a line break or #.` }
    if (!/^(?:\/|[A-Za-z]:[\\/])/.test(l.folder)) return { error: `The folder ${l.folder} must be a full path, such as /Users/me/code/app.` }
    for (const [name, v] of [
      ['branch', l.branch],
      ['base', l.base]
    ] as const) {
      if (v !== undefined && (!BRANCH_RE.test(v) || v.includes('..'))) return { error: `The ${name} ${JSON.stringify(v)} is not a branch name.` }
    }
    if (l.base && !l.branch) return { error: `${l.folder}: a base needs a branch. Leave both out to review the branch that is checked out in the folder.` }
    const ref: ChangeRef = {
      provider: 'local',
      host: 'local',
      project: l.folder.replace(/(.)[\\/]+$/, '$1'),
      iid: 0,
      ...(l.branch ? { branch: l.branch } : {}),
      ...(l.base ? { base: l.base } : {}),
      ...(l.uncommitted ? { uncommitted: true } : {})
    }
    const line = localChangeLine(ref)
    const back = parseLocalChange(line, 0)
    if (!back || localChangeLine(back) !== line) return { error: `The local change ${line} cannot be read back.` }
    lines.push(line)
  }
  return { text: lines.join('\n'), count: lines.length }
}

/** The ID of a new review when the caller gives none: the first issue key, else the first change as `<repository>-<number>`, as the New review form does. */
export function suggestId(issues: string[], urls: string[]): string | null {
  for (const i of issues) {
    const key = parseIssueKey(i)
    if (key) return key
  }
  const first = urls.map(parseChangeUrl).find((r) => r !== null)
  return first ? `${first.project.split('/').pop()}-${first.iid}` : null
}
