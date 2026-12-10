import { describe, expect, it } from 'vitest'
import { applyViewedChange, commitKey, deriveViewed, isCommitMark, migrateLegacy, upgradeCommitMarks, type FileCommits } from '../src/shared/viewed-commits'

const ORDER = ['c1', 'c2', 'c3']
const file = (path: string, shas: string[], fp = 'fp'): FileCommits => ({ path, shas, order: ORDER, fp })
const FILES = new Map<string, FileCommits>([
  ['a', file('src/a.txt', ['c1', 'c2'])],
  ['b', file('b.txt', ['c3'])],
  ['empty', file('empty.txt', [])]
])
const set = (...keys: string[]): Set<string> => new Set(keys)

describe('deriveViewed', () => {
  it('shows a file as viewed when every commit that changed it is viewed', () => {
    // Arrange
    const marks = set(commitKey('src/a.txt', 'c1'), commitKey('src/a.txt', 'c2'), commitKey('b.txt', 'c3'))

    // Act
    const viewed = deriveViewed(marks, FILES)

    // Assert
    expect(viewed.has('a')).toBe(true)
    expect(viewed.has('b')).toBe(true)
  })

  it('does not show a file as viewed while one of its commits is not', () => {
    // Arrange
    const marks = set(commitKey('src/a.txt', 'c1'))

    // Act and Assert
    expect(deriveViewed(marks, FILES).has('a')).toBe(false)
  })

  it('keeps the commit marks in the result, so the chips can read them', () => {
    // Arrange
    const marks = set(commitKey('src/a.txt', 'c1'))

    // Act and Assert
    expect(deriveViewed(marks, FILES).has(commitKey('src/a.txt', 'c1'))).toBe(true)
  })

  it('never shows a file with no known commits as viewed by itself, but keeps a mark that it has', () => {
    // Act and Assert
    expect(deriveViewed(set(), FILES).has('empty')).toBe(false)
    expect(deriveViewed(set('empty', 'local:x'), FILES).has('empty')).toBe(true)
    expect(deriveViewed(set('local:x'), FILES).has('local:x')).toBe(true)
  })

  it('does not change the marks it is given', () => {
    // Arrange
    const marks = set(commitKey('b.txt', 'c3'))

    // Act
    deriveViewed(marks, FILES)

    // Assert
    expect([...marks]).toEqual([commitKey('b.txt', 'c3')])
  })
})

describe('applyViewedChange', () => {
  const change = (marks: Set<string>, edit: (v: Set<string>) => void): Set<string> => {
    const before = deriveViewed(marks, FILES)
    const after = new Set(before)
    edit(after)
    return applyViewedChange(marks, before, after, FILES)
  }

  it('marks a file by marking each of its commits, and stores no mark on the file itself', () => {
    // Act
    const marks = change(set(), (v) => v.add('a'))

    // Assert
    expect([...marks].sort()).toEqual([commitKey('src/a.txt', 'c1'), commitKey('src/a.txt', 'c2')])
  })

  it('takes a file mark away by removing the marks of its commits', () => {
    // Arrange
    const marks = set(commitKey('src/a.txt', 'c1'), commitKey('src/a.txt', 'c2'), commitKey('b.txt', 'c3'))

    // Act
    const next = change(marks, (v) => v.delete('a'))

    // Assert
    expect([...next]).toEqual([commitKey('b.txt', 'c3')])
  })

  it('marks the file when the last commit is marked, and not before', () => {
    // Arrange
    const one = change(set(), (v) => v.add(commitKey('src/a.txt', 'c1')))

    // Act
    const both = change(one, (v) => v.add(commitKey('src/a.txt', 'c2')))

    // Assert
    expect(deriveViewed(one, FILES).has('a')).toBe(false)
    expect(deriveViewed(both, FILES).has('a')).toBe(true)
  })

  it('takes the file mark away when one commit loses its mark, and the other commits stay viewed', () => {
    // Arrange
    const all = change(set(), (v) => v.add('a'))

    // Act
    const next = change(all, (v) => v.delete(commitKey('src/a.txt', 'c2')))

    // Assert
    expect(deriveViewed(next, FILES).has('a')).toBe(false)
    expect(next.has(commitKey('src/a.txt', 'c1'))).toBe(true)
  })

  it('stores a file with no known commits as it is', () => {
    // Act
    const marks = change(set(), (v) => v.add('empty').add('cb:p|x'))

    // Assert
    expect([...marks].sort()).toEqual(['cb:p|x', 'empty'])
  })

  it('leaves the marks of other files alone', () => {
    // Arrange
    const marks = set(commitKey('b.txt', 'c3'))

    // Act
    const next = change(marks, (v) => v.add('a'))

    // Assert
    expect(next.has(commitKey('b.txt', 'c3'))).toBe(true)
  })
})

describe('migrateLegacy', () => {
  it('turns a mark on a whole file into the marks of its commits', () => {
    // Act
    const r = migrateLegacy(set('a'), FILES, {})

    // Assert
    expect([...r.marks].sort()).toEqual([commitKey('src/a.txt', 'c1'), commitKey('src/a.txt', 'c2')])
    expect(r).toMatchObject({ stale: 0, changed: true })
  })

  it('keeps only the commits up to the old head for a file that changed since it was viewed', () => {
    // Arrange
    const files = new Map([['a', file('src/a.txt', ['c1', 'c3'], 'new')]])

    // Act
    const r = migrateLegacy(set('a'), files, { a: { fp: 'old', head: 'c2' } })

    // Assert
    expect([...r.marks]).toEqual([commitKey('src/a.txt', 'c1')])
    expect(r.stale).toBe(1)
  })

  it('keeps no commit for a changed file when its old head is gone', () => {
    // Arrange
    const files = new Map([['a', file('src/a.txt', ['c1'], 'new')]])

    // Act
    const r = migrateLegacy(set('a'), files, { a: { fp: 'old', head: 'gone' } })

    // Assert
    expect([...r.marks]).toEqual([])
    expect(r.stale).toBe(1)
  })

  it('leaves commit marks, files with no commits and unknown keys as they are', () => {
    // Arrange
    const marks = set(commitKey('src/a.txt', 'c1'), 'empty', 'cb:p|x', 'gone')

    // Act
    const r = migrateLegacy(marks, FILES, {})

    // Assert
    expect([...r.marks].sort()).toEqual(['cb:p|x', commitKey('src/a.txt', 'c1'), 'empty', 'gone'])
    expect(r.changed).toBe(false)
  })
})

describe('commit marks and reviews', () => {
  it('names only the path and the commit, so the same file in another review reads the same marks', () => {
    // Arrange
    const here = new Map([['mr:one|src/a.txt', file('src/a.txt', ['c1', 'c2'])]])
    const there = new Map([['mr:two|src/a.txt', file('src/a.txt', ['c1', 'c2'])]])
    const marks = applyViewedChange(new Set(), new Set(), new Set(['mr:one|src/a.txt']), here)

    // Act and Assert
    expect([...marks].sort()).toEqual([commitKey('src/a.txt', 'c1'), commitKey('src/a.txt', 'c2')])
    expect(deriveViewed(marks, there).has('mr:two|src/a.txt')).toBe(true)
  })

  it('does not show a file as viewed in another review that holds a commit that was not viewed', () => {
    // Arrange
    const marks = new Set([commitKey('src/a.txt', 'c1')])
    const there = new Map([['mr:two|src/a.txt', file('src/a.txt', ['c1', 'c9'])]])

    // Act and Assert
    expect(deriveViewed(marks, there).has('mr:two|src/a.txt')).toBe(false)
  })

  it('tells a commit mark from the mark of a whole file, also when a path holds an at sign', () => {
    // Act and Assert
    expect(isCommitMark(commitKey('node_modules/@types/x.d.ts', 'c1'))).toBe(true)
    expect(isCommitMark('mr:one|node_modules/@types/x.d.ts')).toBe(false)
  })

  it('turns the commit marks of an older version, which named a change, into marks without it', () => {
    // Arrange
    const sha = 'a'.repeat(40)
    const old = new Set([`mr:gitlab.com/team/x!12|src/@a/b.txt@${sha}`, 'mr:gitlab.com/team/x!12|src/a.txt', 'cb:p|x'])

    // Act
    const next = upgradeCommitMarks(old)

    // Assert
    expect([...next].sort()).toEqual(['cb:p|x', commitKey('src/@a/b.txt', sha), 'mr:gitlab.com/team/x!12|src/a.txt'])
  })
})
