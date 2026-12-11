import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { localChangeLine, parseLocalChange } from '../src/shared/provider'
import { parseUrlBox } from '../src/shared/review'
import { blobsChanged, NO_BLOB, repoFacts } from '../src/main/clients/git'
import { readLocalSnapshot } from '../src/main/clients/local'
import { itemsOf, localLines } from '../src/shared/local'

describe('local change lines', () => {
  it('reads a folder, a branch and a base range', () => {
    expect(parseLocalChange('/work/app', 1)).toEqual({ provider: 'local', host: 'local', project: '/work/app', iid: 1 })
    expect(parseLocalChange('/work/app/#feat/x', 2)).toMatchObject({ project: '/work/app', branch: 'feat/x' })
    expect(parseLocalChange('/work/app#dev..feat/x', 3)).toMatchObject({ project: '/work/app', base: 'dev', branch: 'feat/x' })
    expect(parseLocalChange('work/app', 1)).toBeNull()
  })

  it('keeps spaces in a path, numbers local changes and drops repeats', () => {
    const r = parseUrlBox('/my work/app#a\nhttps://github.com/o/r/pull/5\n/my work/app#b\n/my work/app#a', 4)
    expect(r.errors).toEqual([])
    expect(r.duplicates).toBe(1)
    expect(r.refs.map((x) => [x.provider, x.project, x.iid])).toEqual([
      ['local', '/my work/app', 4],
      ['github', 'o/r', 5],
      ['local', '/my work/app', 5]
    ])
  })
})

describe('readLocalSnapshot', () => {
  let dir = ''
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cdt-local-'))
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Ada')
    git('config', 'user.email', 'ada@example.com')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    git('checkout', '-q', '-b', 'feat/x')
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    git('commit', '-qam', 'second change')
    git('checkout', '-q', 'main')
    writeFileSync(join(dir, 'b.txt'), 'main moves\n')
    git('add', '.')
    git('commit', '-q', '-m', 'main moves on')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('compares a named branch with the default branch at their merge base', async () => {
    const snap = await readLocalSnapshot({ provider: 'local', host: 'local', project: dir, iid: 1, branch: 'feat/x' })
    expect(snap.info.title).toBe('feat/x')
    expect(snap.info.author).toBe('Ada')
    expect(snap.info.diffRefs.head).toBe(git('rev-parse', 'feat/x'))
    expect(snap.info.diffRefs.base).toBe(git('rev-parse', 'main~1'))
    expect(snap.info.behindTarget).toBe(1)
    expect(snap.threads).toEqual([])
  })

  it('uses the checked-out commit when no branch is named', async () => {
    git('checkout', '-q', 'feat/x')
    const snap = await readLocalSnapshot({ provider: 'local', host: 'local', project: dir, iid: 1 })
    expect(snap.info.sourceBranch).toBe('feat/x')
    expect(snap.info.diffRefs.head).toBe(git('rev-parse', 'HEAD'))
  })

  it('says which branch is missing', async () => {
    await expect(readLocalSnapshot({ provider: 'local', host: 'local', project: dir, iid: 1, branch: 'nope' })).rejects.toThrow("no branch named 'nope'")
    await expect(readLocalSnapshot({ provider: 'local', host: 'local', project: dir, iid: 1, base: 'nope' })).rejects.toThrow("no branch named 'nope'")
  })

  it('names the folder when it is gone, and does not say that git could not start', async () => {
    const gone = join(dir, 'removed worktree')
    const error = await readLocalSnapshot({ provider: 'local', host: 'local', project: gone, iid: 1 }).catch((e: Error) => e)
    expect((error as Error).message).toContain(gone)
    expect((error as Error).message).toContain('does not exist any more')
    expect((error as Error).message).not.toContain('could not start')
  })
})

describe('the repo picker', () => {
  let dir = ''
  let wt = ''
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'cdt-picker-')))
    wt = join(dir, '..', `${basename(dir)}-wt`)
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Ada')
    git('config', 'user.email', 'ada@example.com')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    git('branch', 'feat/a')
    git('branch', 'feat/b')
    git('worktree', 'add', '-q', wt, 'feat/b')
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(wt, { recursive: true, force: true })
  })

  it('lists the worktrees and the branches, from the main checkout or from a worktree', async () => {
    const fromMain = await repoFacts(dir)
    const fromWorktree = await repoFacts(realpathSync.native(wt))
    for (const facts of [fromMain, fromWorktree]) {
      expect(facts.root).toBe(dir)
      expect(facts.defaultBranch).toBe('main')
      expect(facts.branches.sort()).toEqual(['feat/a', 'feat/b', 'main'])
      expect(facts.worktrees).toEqual([
        { path: dir, branch: 'main' },
        { path: realpathSync.native(wt), branch: 'feat/b' }
      ])
    }
    expect(fromMain.picked).toBe(dir)
    expect(fromWorktree.picked).toBe(realpathSync.native(wt))
  })

  it('refuses a folder that is not a repo', async () => {
    await expect(repoFacts(tmpdir())).rejects.toThrow('is not a git repo')
  })

  it('ticks the picked folder, leaves out the default branch and gives the lines of the ticked items', async () => {
    const info = await repoFacts(realpathSync.native(wt))
    const items = itemsOf(info)
    expect(items.map((i) => [i.kind, i.branch, i.checked, i.uncommitted])).toEqual([
      ['worktree', 'feat/b', true, true],
      ['branch', 'feat/a', false, false]
    ])
    expect(localLines([{ info, items }])).toEqual([`${realpathSync.native(wt)}#main..feat/b?wip`])
    const all = items.map((i) => ({ ...i, checked: true }))
    expect(localLines([{ info, items: all }])).toEqual([`${realpathSync.native(wt)}#main..feat/b?wip`, `${dir}#main..feat/a`])
  })
})

describe('uncommitted work', () => {
  let dir = ''
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  const ref = (extra: object = {}): Parameters<typeof readLocalSnapshot>[0] => ({ provider: 'local', host: 'local', project: dir, iid: 1, ...extra })
  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'cdt-wip-')))
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Ada')
    git('config', 'user.email', 'ada@example.com')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    git('checkout', '-q', '-b', 'feat/x')
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    git('commit', '-qam', 'second')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('reads the line flag back', () => {
    const line = '/work/app#main..feat/x?wip'
    expect(parseLocalChange(line, 1)).toMatchObject({ project: '/work/app', base: 'main', branch: 'feat/x', uncommitted: true })
    expect(parseUrlBox(line).refs.map(localChangeLine)).toEqual([line])
  })

  it('is the committed head when the working tree is clean', async () => {
    const snap = await readLocalSnapshot(ref({ uncommitted: true }))
    expect(snap.info.diffRefs.head).toBe(git('rev-parse', 'HEAD'))
    expect(snap.info.sourceBranch).toBe('feat/x')
  })

  it('adds a commit with the changed and the new files, without touching the repo, and the same work gives the same commit', async () => {
    writeFileSync(join(dir, 'a.txt'), 'three\n')
    writeFileSync(join(dir, 'new.txt'), 'brand new\n')
    const before = git('status', '--porcelain')
    const first = await readLocalSnapshot(ref({ uncommitted: true }))
    const second = await readLocalSnapshot(ref({ uncommitted: true }))
    expect(git('status', '--porcelain')).toBe(before)
    expect(git('rev-parse', 'HEAD')).not.toBe(first.info.diffRefs.head)
    expect(second.info.diffRefs.head).toBe(first.info.diffRefs.head)
    expect(first.info.sourceBranch).toBe('feat/x + uncommitted')
    expect(git('diff', '--name-only', first.info.diffRefs.base, first.info.diffRefs.head).split('\n').sort()).toEqual(['a.txt', 'new.txt'])
    expect(git('show', `${first.info.diffRefs.head}:new.txt`)).toBe('brand new')
  })

  it('leaves the working tree out unless it is asked for', async () => {
    const snap = await readLocalSnapshot(ref())
    expect(snap.info.diffRefs.head).toBe(git('rev-parse', 'HEAD'))
  })

  it('gives the hash of each file that the uncommitted work changes, so a mark ends only when that file changes', async () => {
    writeFileSync(join(dir, 'a.txt'), 'three\n')
    writeFileSync(join(dir, 'new.txt'), 'brand new\n')
    const first = (await readLocalSnapshot(ref({ uncommitted: true }))).info.diffRefs.head
    const blobs = await blobsChanged(dir, first)
    expect(Object.keys(blobs).sort()).toEqual(['a.txt', 'new.txt'])
    expect(blobs['new.txt']).toBe(git('hash-object', 'new.txt'))

    // A change to one file leaves the hash of the other file alone, and the snapshot commit is a new one.
    writeFileSync(join(dir, 'new.txt'), 'brand new, again\n')
    const second = (await readLocalSnapshot(ref({ uncommitted: true }))).info.diffRefs.head
    const next = await blobsChanged(dir, second)
    expect(second).not.toBe(first)
    expect(next['a.txt']).toBe(blobs['a.txt'])
    expect(next['new.txt']).not.toBe(blobs['new.txt'])
  })

  it('gives the empty hash for a file that the uncommitted work deletes', async () => {
    rmSync(join(dir, 'a.txt'))
    const head = (await readLocalSnapshot(ref({ uncommitted: true }))).info.diffRefs.head
    expect((await blobsChanged(dir, head))['a.txt']).toBe(NO_BLOB)
  })
})
