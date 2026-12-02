import type { CombinedPart, FileObject } from './diff'
import type { IssueRow } from './issues'
import {
  isLocalPath,
  localChangeLine,
  parseChangeUrl,
  parseLocalChange,
  changeKey,
  type ChangeInfo,
  type ChangeRef,
  type ChangeSnapshot,
  type Provider
} from './provider'

export const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
export const MAX_URLS = 20
export const MAX_ISSUES = 20

/** One MR or PR of a review, as saved in review.json. */
export interface ReviewMr {
  provider: Provider
  host: string
  projectPath: string
  iid: number
  /** Local changes only. */
  branch?: string
  base?: string
  uncommitted?: boolean
}

export const changeRefOf = (m: ReviewMr): ChangeRef => ({
  provider: m.provider,
  host: m.host,
  project: m.projectPath,
  iid: m.iid,
  ...(m.branch ? { branch: m.branch } : {}),
  ...(m.base ? { base: m.base } : {}),
  ...(m.uncommitted ? { uncommitted: true } : {})
})

export const reviewMrOf = (r: ChangeRef): ReviewMr => ({
  provider: r.provider,
  host: r.host,
  projectPath: r.project,
  iid: r.iid,
  ...(r.branch ? { branch: r.branch } : {}),
  ...(r.base ? { base: r.base } : {}),
  ...(r.uncommitted ? { uncommitted: true } : {})
})

/** What a local change is called in lists: the branch, or the folder name when no branch is named. */
export const changeLabel = (r: ChangeRef): string => r.branch ?? r.project.slice(r.project.lastIndexOf('/') + 1)

export interface SkippedMr {
  key: string
  url: string
  title: string
  reason: string
}

/** review.json (file 00 section 4.2). `provider` and `host` are new, and absent means GitLab at gitlab.com. */
export interface ReviewFile {
  /** The ID of the review. It is unique and required, and it is the name that a review had before it got a title. */
  id: string
  /** An optional title, after the ID. It does not need to be unique. */
  title?: string
  mrs: ReviewMr[]
  skipped: SkippedMr[]
  /** The issue keys, in the order they joined the review. */
  issues: string[]
}

export const NO_CLONE_REASON = 'no local clone in the workspace'

/** The message for a slug, or null when it is valid (file 07 section 6.4). */
export function slugProblem(slug: string): string | null {
  if (!slug) return 'Enter a slug, for example the issue key.'
  if (!SLUG_RE.test(slug)) return `'${slug}' is not a slug: use letters, digits, '.', '_' and '-' only, starting with a letter or digit.`
  return null
}

export interface LineError {
  line: number
  text: string
  message: string
}

export interface ParsedUrls {
  refs: ChangeRef[]
  errors: LineError[]
  duplicates: number
}

/**
 * Split the MR box into URLs (new lines or spaces) and parse each. The same project and number count once.
 * A line that starts with a folder path is one local change, and its spaces belong to the path. Local changes are numbered from `firstLocalIid`.
 */
export function parseUrlBox(text: string, firstLocalIid = 1): ParsedUrls {
  const refs: ChangeRef[] = []
  const errors: LineError[] = []
  const seen = new Set<string>()
  let duplicates = 0
  let nextLocal = firstLocalIid
  const add = (ref: ChangeRef): void => {
    const id = ref.provider === 'local' ? `local|${localChangeLine(ref)}` : `${ref.host}|${changeKey(ref).toLowerCase()}`
    if (seen.has(id)) duplicates++
    else {
      seen.add(id)
      refs.push(ref)
      if (ref.provider === 'local') nextLocal++
    }
  }
  text.split(/\r?\n/).forEach((lineText, i) => {
    if (isLocalPath(lineText)) {
      const ref = parseLocalChange(lineText, nextLocal)
      if (ref) add(ref)
      return
    }
    for (const item of lineText.split(/\s+/).filter(Boolean)) {
      const ref = parseChangeUrl(item)
      if (!ref) {
        errors.push({ line: i + 1, text: item, message: `Line ${i + 1}: '${item}' is not a change request URL.` })
        continue
      }
      add(ref)
    }
  })
  return { refs, errors, duplicates }
}

const KEY_RE = /^(?<project>[A-Za-z][A-Za-z0-9_]*?)-?(?<number>\d+)$/
const JIRA_URL_RE = /^https:\/\/[^/]+\.atlassian\.net(?:\/.*?)?(?:\/browse\/|\/issues\/|[?&]selectedIssue=)(?<key>[A-Za-z][A-Za-z0-9_]*-\d+)(?:[/?#&].*)?$/

/** "proj2813" and "PROJ-2813" give "PROJ-2813". A Jira URL that names a key gives that key. */
export function parseIssueKey(value: string): string | null {
  const url = JIRA_URL_RE.exec(value)
  const raw = url?.groups?.key ?? value
  const m = KEY_RE.exec(raw)
  return m?.groups ? `${m.groups.project.toUpperCase()}-${m.groups.number}` : null
}

export interface ParsedIssues {
  keys: string[]
  errors: string[]
  merged: number
}

/** The issue box takes values separated by new lines, spaces or commas (file 07 section 6.3). */
export function parseIssueBox(text: string): ParsedIssues {
  const keys: string[] = []
  const errors: string[] = []
  let merged = 0
  for (const value of text.split(/[\s,]+/).filter(Boolean)) {
    const key = parseIssueKey(value)
    if (!key) errors.push(`'${value}' is not an issue key or URL, such as PROJ-2813.`)
    else if (keys.includes(key)) merged++
    else keys.push(key)
  }
  return { keys, errors, merged }
}

/** A line of the check list: `<repo>!<iid> (<state>[, draft]) <title>` (file 07 section 6.5 rule 4). */
export interface CheckedMr {
  key: string
  url: string
  title: string
  state: ChangeInfo['state']
  draft: boolean
  /** Folder name of the clone in the workspace, or null when there is none. */
  clone: string | null
  skipped: string | null
  ref: ChangeRef
}

export interface CheckResult {
  mrs: CheckedMr[]
  /** The slug already has a review. */
  slugExists: boolean
}

/** The key that matches a change of a home list with the changes of a review: `<host>/<project>!<iid>`, in lower case. */
export const reviewMrKey = (r: { host: string; project: string; iid: number }): string => `${r.host}/${r.project}!${r.iid}`.toLowerCase()

/** One change of a review, for the panel of the Reviews tab. A remote change has an address, and a local change has a folder that the window can show. */
export interface ReviewChangeLink {
  /** The text of the link, such as `team/api!104` or the branch of a local change. */
  label: string
  /** The address in the browser. Null for a local change. */
  url: string | null
  /** The number of a local change, which the window sends to show its folder. Null for a remote change. */
  localIid: number | null
  /** The tooltip text: the repository of a remote change, or the folder of a local one. */
  tip: string
}

/** One issue of a review, for the panel of the Reviews tab. A spec file has no address. */
export interface ReviewIssueLink {
  key: string
  url: string | null
  file: boolean
}

export interface ReviewSummary {
  slug: string
  /** The ID of the review, or its folder name when review.json cannot be read. */
  id: string
  title: string | null
  mrCount: number | null
  /** The `reviewMrKey` of each change of the review. Empty when review.json cannot be read. */
  mrKeys: string[]
  issueCount: number | null
  /** The changes of the review, remote ones first. Empty when review.json cannot be read. */
  changeLinks: ReviewChangeLink[]
  /** The issues of the review. A Jira key has an address when a Jira access is saved. */
  issueLinks: ReviewIssueLink[]
  /** Modification time of review.json, ISO 8601. */
  modifiedAt: string
  openedAt: string | null
  /** Set when review.json cannot be read. */
  unreadable: boolean
}

/** Stages of the build progress screen (file 07 section 7.2). */
export type StageId = 'clones' | 'login' | 'issues' | 'reading' | 'fetching' | 'diffing' | 'preparing'
export type StageState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed'
export interface BuildStage {
  id: StageId
  label: string
  state: StageState
  detail: string | null
}
export interface BuildProgress {
  slug: string
  /** Position in the queue, 0 when the build runs. */
  queued: number
  stages: BuildStage[]
  /** 0 to 1, including the fraction of items inside the running stage. */
  fraction: number
  startedAt: number
}

export interface BuiltMr {
  key: string
  /** Folder name of the clone. */
  repo: string
  /** The default branch of the clone (origin/HEAD), null when it cannot be read. */
  defaultBranch: string | null
  snapshot: ChangeSnapshot
  /** True for a closed change, which gets no diff. */
  noDiff: boolean
  /** The changed files with their three levels. Empty for a closed change. */
  files: FileObject[]
}

export interface BuildResult {
  generatedAt: string
  id: string
  title: string | null
  viewer: string
  mrs: BuiltMr[]
  /** The combined diff of repos with two or more live changes. */
  combined: CombinedPart[]
  skipped: SkippedMr[]
  /** One row per issue, in the order they joined the review. An issue Jira did not give has an error. */
  issues: IssueRow[]
}

export const STAGE_LABELS: Record<StageId, string> = {
  clones: 'Finding the local clones',
  login: 'Checking your login',
  issues: 'Reading Jira issues',
  reading: 'Reading code changes',
  fetching: 'Fetching missing commits',
  diffing: 'Diffing the files',
  preparing: 'Preparing the review'
}

/** The ID of a review: the saved ID, or the slug. */
export const reviewId = (slug: string, file: { id?: string } | null): string => file?.id?.trim() || slug

/** The longest ID a review can have. The ID is short. */
export const ID_MAX = 50
/** The longest title a review can have. */
export const TITLE_MAX = 200
/** How many characters of the title the lists and the header show. The rest is a tooltip away. */
export const TITLE_SHOWN = 100

export const idTooLongMessage = `The ID can have at most ${ID_MAX} characters.`
export const titleTooLongMessage = `The title can have at most ${TITLE_MAX} characters.`

/** The ID, and after a dash the whole title when there is one. A tooltip uses it. */
export const reviewLabelFull = (id: string, title?: string | null): string => (title?.trim() ? `${id} - ${title.trim()}` : id)

/** The text of a tooltip for a clipped label: the whole label, or undefined when nothing was clipped, so a tooltip never repeats the visible text. */
export const reviewLabelTip = (id: string, title?: string | null): string | undefined =>
  reviewLabel(id, title) === reviewLabelFull(id, title) ? undefined : reviewLabelFull(id, title)

/** What the home list and the header of a review show: the ID, and after a dash the first `TITLE_SHOWN` characters of the title when there is one. A longer title ends with an ellipsis. */
export function reviewLabel(id: string, title?: string | null): string {
  const t = title?.trim()
  if (!t) return id
  return `${id} - ${t.length > TITLE_SHOWN ? `${t.slice(0, TITLE_SHOWN).trimEnd()}…` : t}`
}

export interface BranchStatus {
  kind: 'level' | 'behind' | 'unknown' | 'none'
  label: string
  title: string
  sortValue: number
}

export function branchStatus(info: Pick<ChangeInfo, 'state' | 'draft' | 'targetBranch' | 'behindTarget'>): BranchStatus {
  const { behindTarget: n, targetBranch: target } = info
  if (info.state !== 'opened') return { kind: 'none', label: '–', title: '', sortValue: -1 }
  if (n === null) return { kind: 'unknown', label: '–', title: 'Not known', sortValue: -1 }
  if (n === 0) return { kind: 'level', label: 'Up to date', title: `Level with ${target}`, sortValue: 0 }
  return { kind: 'behind', label: `${n} behind`, title: `${n} ${n === 1 ? 'commit' : 'commits'} behind ${target}. Rebase or merge to catch up.`, sortValue: n }
}

/** The name a review gets when the reviewer types none: the first issue key, else the first change as `<repo>-<number>`. */
export function suggestReviewName(input: { issueKeys: string[]; refs: ChangeRef[] }): string {
  if (input.issueKeys.length > 0) {
    return input.issueKeys[0]
  }
  const first = input.refs[0]
  return first ? (first.provider === 'local' ? changeLabel(first) : `${first.project.slice(first.project.lastIndexOf('/') + 1)}-${first.iid}`) : ''
}

/** An ID for the comparison: one space between the words, and no difference between capitals and small letters. */
export const idKey = (id: string): string => id.trim().replace(/\s+/g, ' ').toLowerCase()

/** The slug of the review that already has this ID, or null. `except` is the review that is being edited, which may keep its own ID. */
export function reviewWithId(id: string, reviews: { slug: string; id: string }[], except?: string): string | null {
  const key = idKey(id)
  if (key === '') return null
  return reviews.find((r) => r.slug !== except && idKey(r.id) === key)?.slug ?? null
}

export const idTakenMessage = (id: string): string => `A review with the ID "${id.trim()}" already exists. Choose another ID.`

/** A folder name made from a review name, free among the existing slugs. */
export function slugFromName(name: string, existing: string[]): string {
  const base =
    name
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[^A-Za-z0-9]+/, '')
      .replace(/-+$/, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'review'
  const taken = new Set(existing.map((s) => s.toLowerCase()))
  let slug = base
  for (let n = 2; taken.has(slug.toLowerCase()); n++) {
    slug = `${base}-${n}`
  }
  return slug
}
