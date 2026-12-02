import { describe, expect, it } from 'vitest'
import { relativeTime } from '../src/shared/relative-time'

const now = new Date('2026-12-02T12:00:00Z')
const ago = (ms: number): string => new Date(now.getTime() - ms).toISOString()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('relativeTime', () => {
  it.each([
    [0, 'just now'],
    [30_000, 'just now'],
    [-5 * MIN, 'just now'], // a clock that is a little off
    [MIN, '1 minute ago'],
    [5 * MIN, '5 minutes ago'],
    [29 * MIN, '29 minutes ago'],
    [30 * MIN, 'half an hour ago'],
    [44 * MIN, 'half an hour ago'],
    [45 * MIN, 'an hour ago'],
    [89 * MIN, 'an hour ago'],
    [2 * HOUR, '2 hours ago'],
    [23 * HOUR, '23 hours ago'],
    [30 * HOUR, 'yesterday'],
    [3 * DAY, '3 days ago'],
    [7 * DAY, '1 week ago'],
    [15 * DAY, '2 weeks ago'],
    [45 * DAY, '1 month ago'],
    [200 * DAY, '6 months ago'],
    [400 * DAY, '1 year ago'],
    [800 * DAY, '2 years ago']
  ])('%i ms ago reads %s', (ms, text) => {
    expect(relativeTime(ago(ms), now)).toBe(text)
  })

  it('returns an unreadable time as it is', () => {
    expect(relativeTime('not a date', now)).toBe('not a date')
  })
})
