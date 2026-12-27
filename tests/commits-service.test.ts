import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { UNCOMMITTED_LABEL } from '../src/shared/local'

// The session holds the result of a build. The tests give it a real clone and a head, and let git answer.
const sessions = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/main/services/session', () => ({ sessionOf: (slug: string) => sessions.get(slug) }))

const { commitsByFile, commitsOfChange, commitsOfFile, fileAtCommit } = await import('../src/main/services/commits')

const dir = mkdtempSync(join(tmpdir(), 'codediff-commits-service-'))
const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
const commit = (file: string, text: string, message: string): string => {
  writeFileSync(join(dir, file), text)
  git('add', '-A')
  git('commit', '-qm', message)
  return git('rev-parse', 'HEAD')
}

let base = ''
let first = ''
let second = ''
let head = ''

const session = (sourceBranch: string): unknown => ({
  result: { mrs: [{ key: 'a/b!1', snapshot: { info: { diffRefs: { base, head }, sourceBranch } } }] },
  cloneOf: new Map([['a/b!1', { dir }]])
})

beforeAll(() => {
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('config', 'core.autocrlf', 'false')
  base = commit('a.txt', 'one\n', 'base')
  commit('c.txt', 'unrelated\n', 'on the base')
  first = commit('a.txt', 'two\n', 'first')
  second = commit('b.txt', 'new\n', 'second')
  head = second
  sessions.set('review', session('feature'))
  sessions.set('local', session(`feature${UNCOMMITTED_LABEL}`))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a change with no clone', () => {
  it('gives the same error for each of the four reads', async () => {
    // Act
    const results = await Promise.all([
      commitsOfFile('nope', 'a/b!1', 'a.txt', 'a.txt'),
      commitsByFile('nope', 'a/b!1'),
      commitsOfChange('nope', 'a/b!1'),
      fileAtCommit('nope', 'a/b!1', first, 'a.txt', 'a.txt')
    ])

    // Assert
    for (const r of results) expect(r).toEqual({ ok: false, error: 'This change has no local clone, so its commits cannot be read.' })
  })

  it('does not find a key that the review does not hold', async () => {
    // Act
    const r = await commitsByFile('review', 'other/repo!9')

    // Assert
    expect(r.ok).toBe(false)
  })
})

describe('commitsOfFile', () => {
  it('lists the commits of the change that touch the file, with their short ids', async () => {
    // Act
    const r = await commitsOfFile('review', 'a/b!1', 'a.txt', 'a.txt')

    // Assert
    expect(r.ok && r.value.map((c) => c.sha)).toEqual([first])
    expect(r.ok && r.value[0]?.short).toBe(first.slice(0, 7))
    expect(r.ok && r.value[0]).not.toHaveProperty('uncommitted')
  })

  it('counts the old path too, so a renamed file keeps its history', async () => {
    // Act
    const r = await commitsOfFile('review', 'a/b!1', 'renamed.txt', 'b.txt')

    // Assert
    expect(r.ok && r.value.map((c) => c.sha)).toEqual([second])
  })

  it('stops at the commit asked for', async () => {
    // Act
    const r = await commitsOfFile('review', 'a/b!1', 'b.txt', 'b.txt', first)

    // Assert
    expect(r.ok && r.value).toEqual([])
  })

  it('marks the snapshot head of a local change with the hash of the file', async () => {
    // Arrange
    const blob = git('rev-parse', `${second}:b.txt`)

    // Act
    const r = await commitsOfFile('local', 'a/b!1', 'b.txt', 'b.txt')

    // Assert
    expect(r.ok && r.value[0]).toMatchObject({ sha: second, uncommitted: true, mark: blob })
  })

  it('reports a git failure as an error and does not throw', async () => {
    // Act
    const r = await commitsOfFile('review', 'a/b!1', 'a.txt', 'a.txt', 'not-a-commit-id')

    // Assert
    expect(r.ok).toBe(false)
  })
})

describe('commitsOfChange', () => {
  it('gives every commit of the change, oldest first, with its author, date and subject', async () => {
    // Act
    const r = await commitsOfChange('review', 'a/b!1')

    // Assert
    expect(r.ok && r.value.map((c) => c.subject)).toEqual(['on the base', 'first', 'second'])
    expect(r.ok && r.value[1]).toMatchObject({ sha: first, short: first.slice(0, 7), author: 'T' })
    expect(r.ok && Date.parse(r.value[1].date)).not.toBeNaN()
    expect(r.ok && r.value.some((c) => c.uncommitted)).toBe(false)
  })

  it('marks the snapshot of uncommitted work, because it is not a real commit', async () => {
    // Act
    const r = await commitsOfChange('local', 'a/b!1')

    // Assert
    expect(r.ok && r.value.map((c) => !!c.uncommitted)).toEqual([false, false, true])
  })
})

describe('commitsByFile', () => {
  it('gives the commits oldest first, and for each file the commits that touch it', async () => {
    // Act
    const r = await commitsByFile('review', 'a/b!1')

    // Assert
    expect(r.ok && r.value.order).toEqual([expect.any(String), first, second])
    expect(r.ok && r.value.files['a.txt']).toEqual([first])
    expect(r.ok && r.value.files['b.txt']).toEqual([second])
    expect(r.ok && r.value.uncommitted).toBeUndefined()
  })

  it('adds the snapshot and its blobs for a local change with uncommitted work', async () => {
    // Act
    const r = await commitsByFile('local', 'a/b!1')

    // Assert
    expect(r.ok && r.value.uncommitted).toEqual({ sha: second, blobs: { 'b.txt': git('rev-parse', `${second}:b.txt`) } })
  })
})

describe('fileAtCommit', () => {
  it('refuses a value that is not a commit id', async () => {
    // Act and Assert
    expect(await fileAtCommit('review', 'a/b!1', 'HEAD', 'a.txt', 'a.txt')).toEqual({ ok: false, error: 'Not a commit id.' })
    expect(await fileAtCommit('review', 'a/b!1', first.toUpperCase(), 'a.txt', 'a.txt')).toEqual({ ok: false, error: 'Not a commit id.' })
  })

  it('refuses a commit that is not part of the change', async () => {
    // Act
    const r = await fileAtCommit('review', 'a/b!1', base, 'a.txt', 'a.txt')

    // Assert
    expect(r).toEqual({ ok: false, error: 'That commit is not part of this change.' })
  })

  it('gives the file as that one commit changed it, against its parent', async () => {
    // Act
    const r = await fileAtCommit('review', 'a/b!1', first, 'a.txt', 'a.txt')

    // Assert
    expect(r.ok && r.value.path).toBe('a.txt')
    expect(r.ok && r.value.status).toBe('M')
    expect(r.ok && r.value.lines).toEqual(['two'])
  })

  it('says so when the commit does not change the file', async () => {
    // Act
    const r = await fileAtCommit('review', 'a/b!1', second, 'a.txt', 'a.txt')

    // Assert
    expect(r).toEqual({ ok: false, error: 'That commit does not change this file.' })
  })
})
