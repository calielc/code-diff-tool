/** A commit of a change, as the Diff tab lists it for a file. */
export interface CommitInfo {
  sha: string
  short: string
  author: string
  /** ISO 8601. */
  date: string
  subject: string
  /** True for the snapshot of the uncommitted work of a local change. It is not a real commit. */
  uncommitted?: boolean
  /** The id that the viewed mark of this commit uses, when it is not the commit itself. For uncommitted work it is the hash of the file, so the mark ends when the file changes. */
  mark?: string
}

/** The commits of a change, oldest first, and for each path the commits that touch it, oldest first. */
export interface ChangeCommits {
  order: string[]
  files: Record<string, string[]>
  /** Local change with uncommitted work: the snapshot commit, and the hash of each changed file in it. Its viewed marks use these hashes. */
  uncommitted?: { sha: string; blobs: Record<string, string> }
}
