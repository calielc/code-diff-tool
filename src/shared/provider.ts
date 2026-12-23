// Provider-neutral model shared by main and renderer. Types and pure helpers only.
// The spec describes GitLab. GitHub is added behind the same shapes.

export type Provider = 'gitlab' | 'github' | 'local'

/** A merge request (GitLab) or pull request (GitHub). */
export interface ChangeRef {
  provider: Provider
  host: string
  /** GitLab: full project path, for example "group/sub/repo". GitHub: "owner/repo". */
  project: string
  /** MR number (GitLab iid) or PR number (GitHub). A local change gets a number that is unique inside its review. */
  iid: number
  /** Local only: the branch to review. Absent means the commit that is checked out in the folder. */
  branch?: string
  /** Local only: the branch to compare with. Absent means the default branch of the repo. */
  base?: string
  /** Local only: the review also holds the uncommitted work of the folder. */
  uncommitted?: boolean
}

/** "<project>!<iid>", the MR key of the spec (file 05 section 9.4), used for both providers. */
export const changeKey = (r: Pick<ChangeRef, 'project' | 'iid'>): string => `${r.project}!${r.iid}`

const GITLAB_RE = /^https:\/\/([^/\s]+)\/(.+?)\/-\/merge_requests\/(\d+)(?:[/?#].*)?$/i
const GITHUB_RE = /^https:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i

/** Read an MR or PR URL. github.com is GitHub. Every other host with /-/merge_requests/ is GitLab. */
export function parseChangeUrl(url: string): ChangeRef | null {
  const trimmed = url.trim()
  const hub = GITHUB_RE.exec(trimmed)
  if (hub && hub[1].toLowerCase() === 'github.com') {
    return { provider: 'github', host: 'github.com', project: `${hub[2]}/${hub[3]}`, iid: Number(hub[4]) }
  }
  const gl = GITLAB_RE.exec(trimmed)
  if (gl) return { provider: 'gitlab', host: gl[1].toLowerCase(), project: gl[2], iid: Number(gl[3]) }
  return null
}

/** The address of a change in the browser. A local change has none. */
export function changeUrl(r: Pick<ChangeRef, 'provider' | 'host' | 'project' | 'iid'>): string | null {
  if (r.provider === 'github') return `https://${r.host}/${r.project}/pull/${r.iid}`
  if (r.provider === 'gitlab') return `https://${r.host}/${r.project}/-/merge_requests/${r.iid}`
  return null
}

const WIP_SUFFIX = '?wip'
const LOCAL_RE = /^(?:\/|[A-Za-z]:[\\/])/

/** True for a line that starts like an absolute folder path. */
export const isLocalPath = (line: string): boolean => LOCAL_RE.test(line.trim())

/**
 * Read a local change: `<folder>`, `<folder>#<branch>` or `<folder>#<base>..<branch>`.
 * The folder is a repo or a worktree. The iid is the number the caller gives this change.
 */
export function parseLocalChange(line: string, iid: number): ChangeRef | null {
  let text = line.trim()
  if (!isLocalPath(text)) return null
  // A branch name cannot hold a question mark, so `?wip` at the end is safe.
  const uncommitted = text.endsWith(WIP_SUFFIX)
  if (uncommitted) text = text.slice(0, -WIP_SUFFIX.length)
  const hash = text.lastIndexOf('#')
  const project = (hash < 0 ? text : text.slice(0, hash)).replace(/(.)[\\/]+$/, '$1')
  const range = hash < 0 ? '' : text.slice(hash + 1)
  const [base, branch] = range.includes('..') ? range.split('..', 2) : ['', range]
  return { provider: 'local', host: 'local', project, iid, ...(branch ? { branch } : {}), ...(base ? { base } : {}), ...(uncommitted ? { uncommitted } : {}) }
}

/** The line that parses back to this local change. */
export const localChangeLine = (r: ChangeRef): string =>
  `${r.project}${r.branch || r.base ? `#${r.base ? `${r.base}..` : ''}${r.branch ?? ''}` : ''}${r.uncommitted ? WIP_SUFFIX : ''}`

export interface Person {
  name: string
  avatarUrl: string | null
}

export type ChangeState = 'opened' | 'closed' | 'merged' | 'locked'

export interface DiffRefs {
  base: string
  start: string
  head: string
}

export interface PipelineJob {
  name: string
  stage: string
  status: string
  allowFailure: boolean
  url: string | null
}

export interface ChangeInfo {
  ref: ChangeRef
  url: string
  state: ChangeState
  title: string
  description: string
  draft: boolean
  author: string
  /** The user names of the people asked to review, or that reviewed. Empty when unknown. */
  reviewers: string[]
  sourceBranch: string
  targetBranch: string
  createdAt: string
  updatedAt: string
  mergedAt: string | null
  closedAt: string | null
  autoMerge: { enabled: boolean; by: string | null }
  /** The source branch does not merge cleanly into the target. null: the host has not worked it out yet. false for a merged or closed change. */
  conflicts: boolean | null
  /** GitLab: diff_refs. GitHub: base = base sha, start = base sha, head = head sha. The merge base is read from git. */
  diffRefs: DiffRefs
  pipeline: { status: string; url: string | null; id: string | number | null; projectId: string | number | null } | null
  userNotesCount: number
  /** Commits that the target branch has and the source branch does not. null: unknown, or the change is merged or closed. */
  behindTarget: number | null
}

export interface Approvals {
  approvedBy: string[]
  userCanApprove: boolean
  userHasApproved: boolean
}

export interface ThreadPosition {
  oldPath: string | null
  newPath: string | null
  oldLine: number | null
  newLine: number | null
}

export interface Note {
  id: number
  author: string
  body: string
  createdAt: string
}

export interface Thread {
  /** GitLab: 40 hex characters. GitHub: the GraphQL node id of the review thread. */
  id: string
  resolvable: boolean
  resolved: boolean
  url: string
  position: ThreadPosition | null
  notes: Note[]
}

export type ReviewerState = 'unreviewed' | 'review_started' | 'reviewed' | 'requested_changes' | 'approved' | 'unapproved'

/** Everything one read of a change returns (file 05 section 2.8, "read order for one MR"). */
export interface ChangeSnapshot {
  info: ChangeInfo
  approvals: Approvals
  threads: Thread[]
  /** The viewer's own review state, null when the viewer is not a reviewer. */
  viewerState: ReviewerState | null
  jobs: PipelineJob[]
  people: Record<string, Person>
  viewer: string
}

/** Thread-id rule per provider. The spec fixes GitLab ids at 40 lowercase hex characters. */
export function isValidThreadId(provider: Provider, id: string): boolean {
  return provider === 'gitlab' ? /^[0-9a-f]{40}$/.test(id) : /^[A-Za-z0-9_=-]{8,200}$/.test(id)
}
