/** What git says about a repo that the reviewer picked in the folder dialog. */
export interface LocalRepoInfo {
  /** The folder of the main checkout. */
  root: string
  name: string
  /** The folder that was picked: the main checkout or one of its worktrees. */
  picked: string
  defaultBranch: string | null
  branches: string[]
  worktrees: { path: string; branch: string | null }[]
}

/** One line of the picker: a worktree or a branch that may be reviewed against a base branch. */
export interface LocalItem {
  /** The folder to read: the worktree, or the repo for a branch with no worktree. */
  path: string
  /** Null for a worktree on a detached head. */
  branch: string | null
  kind: 'worktree' | 'branch'
  checked: boolean
  base: string
  /** Also review the uncommitted work of the folder. Only a worktree has any. */
  uncommitted: boolean
}

export interface LocalGroup {
  info: LocalRepoInfo
  items: LocalItem[]
}

/** The worktrees and branches of a repo as picker lines: the picked folder is ticked, and the default branch itself is left out. */
export function itemsOf(info: LocalRepoInfo): LocalItem[] {
  const base = info.defaultBranch ?? info.branches[0] ?? ''
  const taken = new Set(info.worktrees.map((w) => w.branch))
  const worktrees = info.worktrees
    .filter((w) => w.branch !== info.defaultBranch)
    .map((w): LocalItem => ({ path: w.path, branch: w.branch, kind: 'worktree', checked: w.path === info.picked, base, uncommitted: true }))
  const branches = info.branches
    .filter((b) => b !== info.defaultBranch && !taken.has(b))
    .map((b): LocalItem => ({ path: info.root, branch: b, kind: 'branch', checked: false, base, uncommitted: false }))
  return [...worktrees, ...branches]
}

/** The lines for the ticked items, in the form that the review box reads: `<folder>#<base>..<branch>`. */
export const localLines = (groups: LocalGroup[]): string[] =>
  groups.flatMap((g) => g.items.filter((i) => i.checked).map((i) => `${i.path}#${i.base ? `${i.base}..` : ''}${i.branch ?? ''}${i.uncommitted ? '?wip' : ''}`))

/** The label that a local change carries in its branch name while it holds the uncommitted work of the folder. */
export const UNCOMMITTED_LABEL = ' + uncommitted'

/** True when the head of a local change is the snapshot of the working tree, and not a real commit. */
export const holdsUncommitted = (sourceBranch: string): boolean => sourceBranch.endsWith(UNCOMMITTED_LABEL)
