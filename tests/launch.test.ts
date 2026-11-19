import { describe, expect, it } from 'vitest'
import { parseLaunchRequest } from '../src/shared/launch'

describe('launch requests', () => {
  it('reads flags, repeated and with =', () => {
    expect(
      parseLaunchRequest([
        'app.exe',
        '--mr',
        'https://gitlab.com/g/r/-/merge_requests/1',
        '--mr=https://github.com/o/r/pull/2',
        '--issue',
        'PROJ-1',
        '--title=Card'
      ])
    ).toEqual({
      mrs: ['https://gitlab.com/g/r/-/merge_requests/1', 'https://github.com/o/r/pull/2'],
      issues: ['PROJ-1'],
      title: 'Card',
      review: ''
    })
  })
  it('reads a codediff://new link, with encoded values', () => {
    const link = `codediff://new?mr=${encodeURIComponent('https://github.com/o/r/pull/2')}&issue=PROJ-1&issue=PROJ-2&title=A%20B`
    expect(parseLaunchRequest(['app.exe', link])).toEqual({ mrs: ['https://github.com/o/r/pull/2'], issues: ['PROJ-1', 'PROJ-2'], title: 'A B', review: '' })
  })
  it('reads the review to add to', () => {
    expect(parseLaunchRequest(['--review=PROJ-1', '--mr=https://github.com/o/r/pull/2'])).toMatchObject({ review: 'PROJ-1' })
    expect(parseLaunchRequest(['codediff://new?review=PROJ-9&issue=PROJ-2'])).toMatchObject({ review: 'PROJ-9', issues: ['PROJ-2'] })
  })
  it('ignores other links and arguments with nothing to review', () => {
    expect(parseLaunchRequest(['app.exe'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', 'codediff://other?mr=x'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', 'https://evil.example/new?mr=x'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', '--mr'])).toBeNull()
  })
  it('limits the count and the length', () => {
    const many = Array.from({ length: 80 }, (_, i) => ['--issue', `PROJ-${i}`]).flat()
    expect(parseLaunchRequest(many)!.issues).toHaveLength(50)
    expect(parseLaunchRequest(['--issue', 'x'.repeat(5000)])!.issues[0]).toHaveLength(2000)
  })
})
