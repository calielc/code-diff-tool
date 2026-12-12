import { join } from 'node:path'
import type { PrereqRow } from '../src/shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The boundaries of the checks: the programs, the saved accesses, the AI tool and the workspace folder.
const world = vi.hoisted(() => ({
  runs: new Map<string, { code: number | null; stdout?: string; stderr?: string; launchError?: string | null; timedOut?: boolean }>(),
  access: [] as { kind: string; host: string; email?: string }[],
  llm: { tool: 'claude', custom: undefined as { name: string; command: string; args: string[] } | undefined },
  llmState: 'ok' as 'ok' | 'missing' | 'nologin',
  dirs: new Set<string>(),
  clones: [] as { dir: string }[],
  repoDirs: new Map<string, string[]>()
}))

vi.mock('../src/main/processes/run', () => ({
  timeoutMessage: (c: string) => `timeout ${c}`,
  run: async (command: string, args: string[]) => {
    const r = world.runs.get(`${command} ${args.join(' ')}`) ?? { code: 0, stdout: '' }
    return { code: r.code, stdout: r.stdout ?? '', stderr: r.stderr ?? '', launchError: r.launchError ?? null, timedOut: r.timedOut ?? false }
  }
}))
vi.mock('../src/main/processes/llm', () => ({
  getLlmConfig: () => world.llm,
  llmState: async () => world.llmState,
  loginCommand: () => (world.llm.tool === 'codex' ? 'codex login' : 'claude'),
  missingMessage: () => `tool missing, then reopen the review.`
}))
vi.mock('../src/main/services/credentials', () => ({ listAccess: () => world.access }))
vi.mock('../src/main/services/workspace', () => ({
  isDirectory: async (p: string) => world.dirs.has(p),
  scanClones: async () => world.clones,
  findRepoDirs: async (p: string) => world.repoDirs.get(p) ?? []
}))
vi.mock('node:os', async (original) => ({ ...(await original<object>()), homedir: () => '/home/me' }))

const { atLeast, checkTools, findRootCandidate, parseVersion } = await import('../src/main/services/tools')

const gitOk = (): void => void world.runs.set('git --version', { code: 0, stdout: 'git version 2.45.1 (Apple Git-154)\n' })
const row = async (id: string, root = '/code'): Promise<PrereqRow> => {
  const status = await checkTools(root)
  const found = status.rows.find((r) => r.id === id)
  if (!found) throw new Error(`no row ${id}`)
  return found
}

beforeEach(() => {
  world.runs.clear()
  world.access = []
  world.llm = { tool: 'claude', custom: undefined }
  world.llmState = 'ok'
  world.dirs = new Set(['/code'])
  world.clones = [{ dir: '/code/app' }]
  world.repoDirs.clear()
  gitOk()
  world.runs.set('git config user.name', { code: 0, stdout: 'Ann\n' })
  world.runs.set('claude --version', { code: 0, stdout: 'claude 1.2.3 (Claude Code)' })
})
afterEach(() => vi.unstubAllGlobals())

describe('parseVersion and atLeast', () => {
  it('reads the first numbers of a version text', () => {
    expect(parseVersion('git version 2.39.5 (Apple Git-154)')).toEqual({ major: 2, minor: 39, text: '2.39.5' })
    expect(parseVersion('codex-cli 0.5')).toEqual({ major: 0, minor: 5, text: '0.5' })
    expect(parseVersion('no numbers here')).toBeNull()
  })

  it.each([
    [{ major: 2, minor: 40 }, true],
    [{ major: 2, minor: 39 }, false],
    [{ major: 3, minor: 0 }, true],
    [{ major: 1, minor: 99 }, false]
  ])('compares %j with 2.40', (v, expected) => {
    expect(atLeast(v, 2, 40)).toBe(expected)
  })
})

describe('the git row', () => {
  it('is ready with its version when the identity is set', async () => {
    expect(await row('git')).toMatchObject({ state: 'ready', version: 'git 2.45.1', required: true })
  })

  it('is too old under 2.40', async () => {
    world.runs.set('git --version', { code: 0, stdout: 'git version 2.39.5' })
    expect(await row('git')).toMatchObject({ state: 'too-old', version: '2.39.5' })
  })

  it('is missing when git cannot start, with the command to install it', async () => {
    world.runs.set('git --version', { code: null, launchError: 'ENOENT' })
    const r = await row('git')
    expect(r.state).toBe('missing')
    expect(r.fixCommand).toBeTruthy()
  })

  it('is missing with the time-out text when git hangs, and with its message when it fails', async () => {
    world.runs.set('git --version', { code: -1, timedOut: true })
    expect((await row('git')).detail).toBe('timeout git --version')
    world.runs.set('git --version', { code: 1, stderr: '\nfatal: broken\n' })
    expect((await row('git')).detail).toBe('fatal: broken')
    world.runs.set('git --version', { code: 1 })
    expect((await row('git')).detail).toBe('The check failed.')
  })

  it('is missing when the version text has no number', async () => {
    world.runs.set('git --version', { code: 0, stdout: 'git' })
    expect(await row('git')).toMatchObject({ state: 'missing', detail: 'The check failed.' })
  })

  it('is not set up without a user name, and offers the commands to set it', async () => {
    world.runs.set('git config user.name', { code: 0, stdout: '   ' })
    const r = await row('git')
    expect(r.state).toBe('not-set-up')
    expect(r.fixCommand).toContain('git config --global user.name')
  })

  it('does not check the identity when there is no clone to check it in', async () => {
    world.clones = []
    world.runs.set('git config user.name', { code: 1 })
    expect((await row('git')).state).toBe('ready')
  })
})

describe('the access rows', () => {
  it('are not set up without a token, and say what to add', async () => {
    const gitlab = await row('gitlab')
    expect(gitlab).toMatchObject({ state: 'not-set-up', forge: true, access: { kind: 'gitlab', defaultHost: 'gitlab.com', hosts: [] } })
    expect(gitlab.detail).toContain('GitLab')
    expect(await row('jira')).toMatchObject({ forge: false, access: { defaultHost: '' } })
  })

  it('are ready with their hosts, and the Jira email shows', async () => {
    world.access = [
      { kind: 'github', host: 'github.com' },
      { kind: 'jira', host: 'acme.atlassian.net', email: 'me@example.com' },
      { kind: 'jira', host: 'other.atlassian.net' }
    ]
    expect(await row('github')).toMatchObject({ state: 'ready', detail: 'Access to github.com' })
    expect(await row('jira')).toMatchObject({
      state: 'ready',
      detail: 'Access to acme.atlassian.net, other.atlassian.net',
      access: {
        hosts: [
          { host: 'acme.atlassian.net', email: 'me@example.com' },
          { host: 'other.atlassian.net', email: null }
        ]
      }
    })
  })
})

describe('the AI tool row', () => {
  it('is ready with the version of the tool', async () => {
    expect(await row('ai')).toMatchObject({ state: 'ready', version: 'claude 1.2.3', required: false })
  })

  it('is ready with its name when the tool gives no version, or is a custom command', async () => {
    world.runs.set('claude --version', { code: 0, stdout: 'unknown' })
    expect((await row('ai')).version).toBe('Claude Code')
    world.llm = { tool: 'custom', custom: { name: 'My tool', command: 'mine', args: [] } }
    expect((await row('ai')).version).toBe('My tool')
  })

  it('is missing, with the install command of the tool', async () => {
    world.llmState = 'missing'
    const claude = await row('ai')
    expect(claude).toMatchObject({ state: 'missing', detail: 'tool missing, then press "Check again".' })
    expect(claude.fixCommand).toBeTruthy()
    world.llm = { tool: 'codex', custom: undefined }
    expect((await row('ai')).fixCommand).toBe('npm install -g @openai/codex')
    world.llm = { tool: 'custom', custom: undefined }
    expect((await row('ai')).fixCommand).toBeNull()
  })

  it('needs a login when the tool has none, and names the command', async () => {
    world.llmState = 'nologin'
    world.llm = { tool: 'codex', custom: undefined }
    expect(await row('ai')).toMatchObject({ state: 'needs-login', fixCommand: 'codex login' })
  })
})

describe('the workspace root row', () => {
  it('is not set up without a root', async () => {
    const status = await checkTools(undefined)
    expect(status.rows.find((r) => r.id === 'root')).toMatchObject({ state: 'not-set-up' })
  })

  it('is missing when the folder is not there', async () => {
    world.dirs.clear()
    expect(await row('root')).toMatchObject({ state: 'missing' })
  })

  it('is not set up when the folder holds no clone', async () => {
    world.clones = []
    expect(await row('root')).toMatchObject({ state: 'not-set-up' })
  })

  it('is ready and counts the clones', async () => {
    world.clones = [{ dir: '/code/a' }]
    expect(await row('root')).toMatchObject({ state: 'ready', version: '/code', note: 'Found 1 repository.' })
    world.clones = [{ dir: '/code/a' }, { dir: '/code/b' }]
    expect((await row('root')).note).toBe('Found 2 repositories.')
  })
})

describe('checkTools', () => {
  it('is not ready without a token for a host, even when git and the root are ready', async () => {
    const status = await checkTools('/code')
    expect(status.ready).toBe(false)
    expect(status.workspaceRoot).toBe('/code')
    expect(status.rows.map((r) => r.id)).toEqual(['git', 'gitlab', 'github', 'jira', 'ai', 'root'])
  })

  it('is ready with git, the root and one forge token, and the AI tool and Jira stay optional', async () => {
    world.access = [{ kind: 'github', host: 'github.com' }]
    world.llmState = 'missing'
    expect((await checkTools('/code')).ready).toBe(true)
  })

  it('does not count a Jira token as a forge token', async () => {
    world.access = [{ kind: 'jira', host: 'acme.atlassian.net', email: 'me@example.com' }]
    expect((await checkTools('/code')).ready).toBe(false)
  })

  it('is not ready when a required row is not ready', async () => {
    world.access = [{ kind: 'github', host: 'github.com' }]
    world.runs.set('git --version', { code: 0, stdout: 'git version 2.1.0' })
    expect((await checkTools('/code')).ready).toBe(false)
    expect((await checkTools(undefined)).workspaceRoot).toBeNull()
  })
})

describe('findRootCandidate', () => {
  const at = (name: string): string => join('/home/me', name)

  it('gives the first common code folder that holds a repository', async () => {
    world.dirs = new Set([at('Projects'), at('dev')])
    world.repoDirs.set(at('Projects'), [])
    world.repoDirs.set(at('dev'), [join(at('dev'), 'app')])
    expect(await findRootCandidate()).toBe(at('dev'))
  })

  it('prefers the earlier folder in the list', async () => {
    world.dirs = new Set([at('code'), at('dev')])
    world.repoDirs.set(at('code'), [join(at('code'), 'a')])
    world.repoDirs.set(at('dev'), [join(at('dev'), 'b')])
    expect(await findRootCandidate()).toBe(at('code'))
  })

  it('gives nothing when no folder holds a repository', async () => {
    world.dirs = new Set([at('code')])
    expect(await findRootCandidate()).toBeNull()
  })
})
