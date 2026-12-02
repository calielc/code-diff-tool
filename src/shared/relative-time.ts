/** The full date and time in the language of the computer, for the tooltip that goes with `relativeTime`. */
export function fullDateTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })
}

/**
 * A time as people say it: "just now", "5 minutes ago", "half an hour ago", "yesterday". The time itself is not changed, and a list that
 * sorts by it still sorts by the real value. `now` is a seam: it defaults to the current time.
 * A time in the future, which a clock that is a little off can give, counts as "just now".
 */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return iso
  const minutes = Math.floor((now.getTime() - then) / 60_000)
  const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (minutes < 1) return 'just now'
  if (minutes < 30) return plural(minutes, 'minute')
  if (minutes < 45) return 'half an hour ago'
  if (minutes < 90) return 'an hour ago'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return plural(hours, 'hour')
  const days = Math.floor(minutes / 1440)
  if (days < 2) return 'yesterday'
  if (days < 7) return plural(days, 'day')
  if (days < 30) return plural(Math.floor(days / 7), 'week')
  if (days < 365) return plural(Math.floor(days / 30), 'month')
  return plural(Math.floor(days / 365), 'year')
}
