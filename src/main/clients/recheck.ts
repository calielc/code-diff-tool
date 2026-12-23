/** The time the host gets to finish its merge check before the second read. */
export const RECHECK_MS = 1500

/**
 * GitLab and GitHub check for conflicts in the background, and the first read starts the check.
 * The lists keep a snapshot until the change gets a new updated time, so one more read is worth the wait.
 * A second unknown answer, or a failed read, stays unknown.
 */
export async function recheckConflicts(read: () => Promise<boolean | null>, waitMs = RECHECK_MS): Promise<boolean | null> {
  await new Promise((done) => setTimeout(done, waitMs))
  return read().catch(() => null)
}
