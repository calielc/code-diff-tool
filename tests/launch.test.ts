import { describe, expect, it } from 'vitest'
import { parseLaunchRequest } from '../src/shared/launch'

describe('launch requests', () => {
  it('reads flags, repeated and with =', () => {
    expect(
      parseLaunchRequest([
        'app.exe',
        '--remote-change',
        'https://gitlab.com/g/r/-/merge_requests/1',
        '--remote-change=https://github.com/o/r/pull/2',
        '--issue',
        'PROJ-1',
        '--title=Card'
      ])
    ).toEqual({
      id: '',
      mrs: ['https://gitlab.com/g/r/-/merge_requests/1', 'https://github.com/o/r/pull/2'],
      issues: ['PROJ-1'],
      title: 'Card',
      specs: []
    })
  })
  it('reads the ID, the local changes and the spec files', () => {
    expect(
      parseLaunchRequest([
        '--id=PROJ-9',
        '--local-change=/work/api#main..feature?wip',
        '--spec=/docs/a.md',
        '--file=/docs/b.txt',
        '--remote-change=https://github.com/o/r/pull/2'
      ])
    ).toEqual({
      id: 'PROJ-9',
      title: '',
      mrs: ['/work/api#main..feature?wip', 'https://github.com/o/r/pull/2'],
      issues: [],
      specs: ['/docs/a.md', '/docs/b.txt']
    })
  })
  it('reads a codediff://review link, with encoded values', () => {
    const link = `codediff://review?id=PROJ-3&remote-change=${encodeURIComponent('https://github.com/o/r/pull/2')}&local-change=${encodeURIComponent('/w/a#b')}&issue=PROJ-1&issue=PROJ-2&spec=${encodeURIComponent('/d/s.md')}&title=A%20B`
    expect(parseLaunchRequest(['app.exe', link])).toEqual({
      id: 'PROJ-3',
      mrs: ['https://github.com/o/r/pull/2', '/w/a#b'],
      issues: ['PROJ-1', 'PROJ-2'],
      specs: ['/d/s.md'],
      title: 'A B'
    })
  })
  it('keeps --review as the same flag as --id, and the last ID and title win', () => {
    expect(parseLaunchRequest(['--review=PROJ-1', '--remote-change=https://github.com/o/r/pull/2'])).toMatchObject({ id: 'PROJ-1' })
    expect(parseLaunchRequest(['codediff://review?review=PROJ-9&issue=PROJ-2'])).toMatchObject({ id: 'PROJ-9', issues: ['PROJ-2'] })
    expect(parseLaunchRequest(['--id=A', '--id=B', '--title=x', '--title=y', '--issue=PROJ-1'])).toMatchObject({ id: 'B', title: 'y' })
  })
  it('takes several of each: remote changes, local changes, issues and spec files', () => {
    const r = parseLaunchRequest([
      '--remote-change=https://github.com/o/r/pull/1',
      '--remote-change=https://github.com/o/r/pull/2',
      '--local-change=/w/a#main..f1',
      '--local-change=/w/b',
      '--issue=PROJ-1',
      '--issue=PROJ-2',
      '--spec=/d/a.md',
      '--spec=/d/b.md'
    ])!
    expect(r.mrs).toHaveLength(4)
    expect(r.issues).toEqual(['PROJ-1', 'PROJ-2'])
    expect(r.specs).toEqual(['/d/a.md', '/d/b.md'])
  })
  it('still reads the first link name, new', () => {
    expect(parseLaunchRequest(['codediff://new?id=PROJ-1'])).toMatchObject({ id: 'PROJ-1' })
  })
  it('still reads --mr and --pr as change URLs', () => {
    expect(parseLaunchRequest(['--mr=https://github.com/o/r/pull/2', '--pr=https://github.com/o/r/pull/3'])!.mrs).toEqual([
      'https://github.com/o/r/pull/2',
      'https://github.com/o/r/pull/3'
    ])
    expect(parseLaunchRequest(['codediff://review?pr=https://github.com/o/r/pull/4'])!.mrs).toHaveLength(1)
  })
  it('lists are distinct', () => {
    expect(parseLaunchRequest(['--issue=PROJ-1', '--issue=PROJ-1', '--issue=PROJ-2'])!.issues).toEqual(['PROJ-1', 'PROJ-2'])
  })
  it('ignores other links and arguments with nothing to review', () => {
    expect(parseLaunchRequest(['app.exe'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', 'codediff://other?remote-change=x'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', 'https://evil.example/new?remote-change=x'])).toBeNull()
    expect(parseLaunchRequest(['app.exe', '--mr'])).toBeNull()
  })
  it('limits the count and the length', () => {
    expect(parseLaunchRequest(['--id=' + 'x'.repeat(80)])!.id).toHaveLength(50)
    expect(parseLaunchRequest(['--id=a', '--title=' + 'x'.repeat(300)])!.title).toHaveLength(200)
    const many = Array.from({ length: 80 }, (_, i) => ['--issue', `PROJ-${i}`]).flat()
    expect(parseLaunchRequest(many)!.issues).toHaveLength(50)
    expect(parseLaunchRequest(['--issue', 'x'.repeat(5000)])!.issues[0]).toHaveLength(2000)
  })
})
