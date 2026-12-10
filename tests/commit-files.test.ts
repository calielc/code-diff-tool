import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitFiles } from '../src/main/clients/git'

const dir = mkdtempSync(join(tmpdir(), 'codediff-commit-files-'))
const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('commitFiles', () => {
  it('lists the commits of a range, oldest first, and for each path the commits that touch it', async () => {
    // Arrange
    git('init', '-q')
    git('config', 'user.name', 'T')
    git('config', 'user.email', 't@example.com')
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    writeFileSync(join(dir, 'src', 'b ü.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD')
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    git('commit', '-qam', 'first')
    const first = git('rev-parse', 'HEAD')
    writeFileSync(join(dir, 'a.txt'), 'three\n')
    writeFileSync(join(dir, 'src', 'b ü.txt'), 'two\n')
    git('commit', '-qam', 'second')
    const second = git('rev-parse', 'HEAD')

    // Act
    const r = await commitFiles(dir, base, second)

    // Assert
    expect(r.order).toEqual([first, second])
    expect(r.files['a.txt']).toEqual([first, second])
    expect(r.files['src/b ü.txt']).toEqual([second])
    expect(Object.keys(r.files).sort()).toEqual(['a.txt', 'src/b ü.txt'])
  })

  it('refuses a value that is not a commit id', async () => {
    // Act and Assert
    await expect(commitFiles(dir, 'main', 'HEAD')).rejects.toThrow(/Not a commit id/)
  })
})
