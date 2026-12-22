import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { snapshotWorktree } from '../src/main/clients/git'

let dir = ''
const git = (...a: string[]): string => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' }).trim()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codediff-harden-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// A folder can come from a tool call, so its own git settings must not run a program while the app reads it.
describe.skipIf(process.platform === 'win32')('reading a work tree with a hostile repo setting', () => {
  it('does not run the program that core.fsmonitor names', async () => {
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 't')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    const marker = join(tmpdir(), `codediff-marker-${Date.now()}`)
    const hook = join(dir, 'hook.sh')
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nprintf '\\0'\n`)
    chmodSync(hook, 0o755)
    git('config', 'core.fsmonitor', hook)
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    expect(await snapshotWorktree(dir)).not.toBeNull()
    const ran = existsSync(marker)
    rmSync(marker, { force: true })
    expect(ran).toBe(false)
  })
})
