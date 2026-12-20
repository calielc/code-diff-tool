import { describe, expect, it } from 'vitest'
import {
  commitEdit,
  commitsEdit,
  commitsInRange,
  fileEdit,
  listCommits,
  parseFileId,
  parseWhen,
  resolveSha,
  type ViewedFile
} from '../src/shared/control-viewed'
import { commitKey } from '../src/shared/viewed-commits'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const file = (mr: string, path: string, shas: string[]): ViewedFile => ({
  id: `mr:${mr}|${path}`,
  mr,
  path,
  commits: shas.map((sha) => ({ sha, mark: sha }))
})
const files = [file('r!1', 'x.ts', [A, B]), file('r!1', 'y.ts', [B]), file('r!2', 'x.ts', [C]), file('r!1', 'new.txt', [])]
const order = { 'r!1': [A, B], 'r!2': [C] }

describe('listCommits', () => {
  it('counts the files of each commit and the viewed ones', () => {
    const marks = new Set([commitKey('x.ts', B), commitKey('y.ts', B)])
    const list = listCommits(files, order, marks)
    expect(list.map((l) => l.mr)).toEqual(['r!1', 'r!2'])
    const [a, b] = list[0].commits
    expect(a).toMatchObject({ sha: A, files: 1, viewedFiles: 0, viewed: false })
    expect(b).toMatchObject({ sha: B, files: 2, viewedFiles: 2, viewed: true })
  })

  it('lists one change when asked, and an empty list for an unknown one', () => {
    expect(listCommits(files, order, new Set(), 'r!2')).toHaveLength(1)
    expect(listCommits(files, order, new Set(), 'nope')).toEqual([])
  })

  it('does not call a commit viewed when it changed no file', () => {
    expect(listCommits([], { 'r!1': [A] }, new Set())[0].commits[0]).toMatchObject({ files: 0, viewed: false })
  })
})

describe('resolveSha', () => {
  it('takes the whole hash or a prefix of 7 characters or more', () => {
    expect(resolveSha(A, order)).toEqual({ sha: A })
    expect(resolveSha('AAAAAAA', order)).toEqual({ sha: A })
  })

  it('refuses a short prefix, an unknown commit and an ambiguous prefix', () => {
    expect(resolveSha('aaaa', order)).toMatchObject({ error: expect.stringContaining('at least 7') })
    expect(resolveSha('ddddddd', order)).toMatchObject({ error: expect.stringContaining('No commit') })
    expect(resolveSha('aaaaaaa', { x: [A, 'a'.repeat(7) + 'b'.repeat(33)] })).toMatchObject({ error: expect.stringContaining('More than one') })
  })
})

describe('commitEdit', () => {
  it('marks the commit on every file that it changed, in every change', () => {
    const e = commitEdit(files, B, true)
    expect(e).toEqual({ add: [commitKey('x.ts', B), commitKey('y.ts', B)], remove: [], files: 2 })
  })

  it('takes the marks away', () => {
    expect(commitEdit(files, B, false)).toMatchObject({ add: [], remove: [commitKey('x.ts', B), commitKey('y.ts', B)] })
  })

  it('limits the edit to one change', () => {
    expect(commitEdit(files, C, true, 'r!2')).toMatchObject({ files: 1 })
    expect(commitEdit(files, C, true, 'r!1')).toMatchObject({ error: expect.stringContaining('r!1') })
  })

  it('uses the mark id of uncommitted work, and not the commit', () => {
    const wip: ViewedFile = { id: 'mr:l#1|w.ts', mr: 'l#1', path: 'w.ts', commits: [{ sha: A, mark: 'blob123' }] }
    expect(commitEdit([wip], A, true)).toMatchObject({ add: [commitKey('w.ts', 'blob123')] })
  })

  it('refuses a commit that changed no file', () => {
    expect(commitEdit(files, 'd'.repeat(40), true)).toMatchObject({ error: expect.stringContaining('changed no file') })
  })
})

describe('fileEdit', () => {
  it('marks every commit of a file', () => {
    expect(fileEdit(files, 'y.ts', true)).toEqual({ add: [commitKey('y.ts', B)], remove: [], files: 1 })
    expect(fileEdit(files, 'x.ts', false, 'r!1')).toMatchObject({ remove: [commitKey('x.ts', A), commitKey('x.ts', B)] })
  })

  it('finds a renamed file by its old path, and marks it under its new path', () => {
    const renamed = [{ id: 'mr:r!1|new/name.ts', mr: 'r!1', path: 'new/name.ts', oldPath: 'old/name.ts', commits: [{ sha: A, mark: A }] }]
    expect(fileEdit(renamed, 'old/name.ts', true)).toEqual({ add: [commitKey('new/name.ts', A)], remove: [], files: 1 })
    expect(fileEdit(renamed, 'new/name.ts', true)).toMatchObject({ files: 1 })
  })

  it('marks the file itself when it has no commits', () => {
    expect(fileEdit(files, 'new.txt', true)).toMatchObject({ add: ['mr:r!1|new.txt'] })
  })

  it('asks for the change when two changes have the path, and refuses an unknown path', () => {
    expect(fileEdit(files, 'x.ts', true)).toMatchObject({ error: expect.stringContaining('more than one change') })
    expect(fileEdit(files, 'nope.ts', true)).toMatchObject({ error: expect.stringContaining('No file') })
  })
})

describe('parseFileId', () => {
  it('splits the id of the Linear view and keeps a bar inside the path', () => {
    expect(parseFileId('mr:r!1|src/a.ts')).toEqual({ mr: 'r!1', path: 'src/a.ts' })
    expect(parseFileId('mr:r!1|a|b.ts')).toEqual({ mr: 'r!1', path: 'a|b.ts' })
  })

  it('gives null for anything else', () => {
    expect(parseFileId(null)).toBeNull()
    expect(parseFileId('combined:x')).toBeNull()
    expect(parseFileId('mr:nobar')).toBeNull()
  })
})

describe('listCommits with dates', () => {
  it('adds the date, author and subject that git gave, and leaves them out when it gave none', () => {
    const meta = { [A]: { date: '2026-11-01T10:00:00+01:00', author: 'Ann', subject: 'first' } }
    const [list] = listCommits(files, order, new Set(), 'r!1', meta)
    expect(list.commits[0]).toMatchObject({ sha: A, date: '2026-11-01T10:00:00+01:00', author: 'Ann', subject: 'first' })
    expect(list.commits[1]).not.toHaveProperty('date')
  })
})

describe('parseWhen', () => {
  it('reads a day as the start of that day on this computer', () => {
    expect(parseWhen('2026-12-01')).toBe(new Date(2026, 11, 1).getTime())
    expect(parseWhen(' 2026-12-01 ')).toBe(new Date(2026, 11, 1).getTime())
  })

  it('reads a full time', () => {
    expect(parseWhen('2026-12-01T09:30:00Z')).toBe(Date.UTC(2026, 11, 1, 9, 30))
  })

  it('refuses text that is not a date, and says what to write', () => {
    expect(parseWhen('last tuesday')).toMatchObject({ error: expect.stringContaining('2026-12-01') })
    expect(parseWhen('')).toMatchObject({ error: expect.any(String) })
  })
})

describe('commitsInRange', () => {
  const day = (d: number): string => new Date(2026, 10, d, 12).toISOString()
  const commits = [
    { sha: A, date: day(1) },
    { sha: B, date: day(10) },
    { sha: C, date: day(20) },
    { sha: 'w'.repeat(40), date: day(5), uncommitted: true }
  ]

  it('takes the commits before a day, and not that day', () => {
    expect(commitsInRange(commits, { before: '2026-11-10' })).toEqual([A])
    expect(commitsInRange(commits, { before: '2026-11-11' })).toEqual([A, B])
  })

  it('takes the commits from a day on, and that day is included', () => {
    expect(commitsInRange(commits, { after: '2026-11-10' })).toEqual([B, C])
    expect(commitsInRange(commits, { after: '2026-11-11' })).toEqual([C])
  })

  it('takes a range with both, and never the snapshot of uncommitted work', () => {
    expect(commitsInRange(commits, { after: '2026-11-02', before: '2026-11-30' })).toEqual([B, C])
    expect(commitsInRange(commits, { before: '2027-01-01' })).toEqual([A, B, C])
  })

  it('refuses no bound, a bad date and a range that ends before it starts', () => {
    expect(commitsInRange(commits, {})).toMatchObject({ error: expect.stringContaining('before, after') })
    expect(commitsInRange(commits, { before: 'soon' })).toMatchObject({ error: expect.stringContaining('not a date') })
    expect(commitsInRange(commits, { after: 'soon' })).toMatchObject({ error: expect.stringContaining('not a date') })
    expect(commitsInRange(commits, { after: '2026-11-20', before: '2026-11-10' })).toMatchObject({ error: expect.stringContaining('earlier') })
  })

  it('gives nothing, and no error, when no commit is in the range', () => {
    expect(commitsInRange(commits, { before: '2020-01-01' })).toEqual([])
  })
})

describe('commitsEdit', () => {
  it('marks the files of many commits, and lists a shared mark once', () => {
    const e = commitsEdit(files, [A, B], true)
    expect(e.add.sort()).toEqual([commitKey('x.ts', A), commitKey('x.ts', B), commitKey('y.ts', B)].sort())
    expect(e.files).toBe(2)
    expect(e.remove).toEqual([])
  })

  it('takes the marks away, and can be limited to one change', () => {
    expect(commitsEdit(files, [A, B, C], false, 'r!2')).toEqual({ add: [], remove: [commitKey('x.ts', C)], files: 1 })
  })

  it('does nothing for no commits', () => {
    expect(commitsEdit(files, [], true)).toEqual({ add: [], remove: [], files: 0 })
  })
})
