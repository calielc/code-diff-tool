// The age groups of an update time. The group mode `updated` and the Updated filter share them.

/** The age groups of the mode `updated`, newest first. */
export const UPDATE_BUCKETS = [
  ['today', 'Today'],
  ['days', 'Past few days'],
  ['weeks', 'Past few weeks'],
  ['months', 'Months ago']
] as const
export type UpdateBucket = (typeof UPDATE_BUCKETS)[number][0]

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The age group of an update time, by the time that passed since `now`. Today is the last 36 hours. Past few days is up to 7 days, past few weeks up to 30 days, and the rest is months ago. An unreadable time counts as months ago, and a time in the future counts as today. */
export function updateBucket(updatedAt: string, now: number = Date.now()): UpdateBucket {
  const time = Date.parse(updatedAt)
  if (Number.isNaN(time)) return 'months'
  const age = now - time
  if (age <= 36 * HOUR) return 'today'
  if (age <= 7 * DAY) return 'days'
  return age <= 30 * DAY ? 'weeks' : 'months'
}
