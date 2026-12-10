/** A commit of a change, as the Diff tab lists it for a file. */
export interface CommitInfo {
  sha: string
  short: string
  author: string
  /** ISO 8601. */
  date: string
  subject: string
}

/** The commits of a change, oldest first, and for each path the commits that touch it, oldest first. */
export interface ChangeCommits {
  order: string[]
  files: Record<string, string[]>
}
