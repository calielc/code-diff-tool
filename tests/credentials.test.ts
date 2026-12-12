import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ folder: '', encryption: true, whoAmI: vi.fn() }))

vi.mock('electron', () => ({
  app: { getPath: () => env.folder },
  safeStorage: {
    isEncryptionAvailable: () => env.encryption,
    // A reversible stand-in for the operating system protection, so a test can tell the token is not in the file as plain text.
    encryptString: (s: string) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`),
    decryptString: (b: Buffer) => {
      const text = b.toString()
      if (!text.startsWith('enc:')) throw new Error('cannot decrypt')
      return Buffer.from(text.slice(4), 'base64').toString()
    }
  }
}))
vi.mock('../src/main/clients/rest-api', async (original) => ({ ...(await original<object>()), restApi: (...a: unknown[]) => env.whoAmI(...a) }))

type Credentials = typeof import('../src/main/services/credentials')
let c: Credentials
const file = (): string => join(env.folder, 'credentials.json')

beforeEach(async () => {
  env.folder = mkdtempSync(join(tmpdir(), 'cd-cred-'))
  env.encryption = true
  env.whoAmI.mockReset().mockResolvedValue({ username: 'ann', login: 'ann', displayName: 'Ann' })
  vi.resetModules() // the module keeps the saved tokens in memory, so every test starts with a new copy
  c = await import('../src/main/services/credentials')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(env.folder, { recursive: true, force: true })
})

describe('saveAccess', () => {
  it('checks the token against the service and saves it encrypted', async () => {
    const r = await c.saveAccess('github', 'GitHub.com', { token: ' ghp_secret ' })
    expect(r).toEqual({ ok: true, user: 'ann' })
    expect(readFileSync(file(), 'utf8')).not.toContain('ghp_secret') // never in plain text
    expect(c.getCredential('github', 'github.com')).toEqual({ token: 'ghp_secret' })
  })

  it('normalises the host to its name, and keeps a token for each host apart', async () => {
    await c.saveAccess('gitlab', 'https://GitLab.com/some/path', { token: 'one' })
    await c.saveAccess('gitlab', 'gitlab.example.org', { token: 'two' })
    expect(c.getCredential('gitlab', 'gitlab.com')?.token).toBe('one')
    expect(c.getCredential('gitlab', 'gitlab.example.org')?.token).toBe('two')
    expect(c.getCredential('github', 'gitlab.com')).toBeNull()
  })

  it('keeps the Jira email, and lists the accesses without any token', async () => {
    await c.saveAccess('jira', 'acme.atlassian.net', { token: 'jt', email: ' me@example.com ' })
    expect(c.getCredential('jira', 'acme.atlassian.net')).toEqual({ token: 'jt', email: 'me@example.com' })
    expect(c.listAccess()).toEqual([{ kind: 'jira', host: 'acme.atlassian.net', email: 'me@example.com' }])
    expect(JSON.stringify(c.listAccess())).not.toContain('jt')
  })

  it.each([
    ['an empty host', 'github', '  ', { token: 'x' }, 'Enter a host name.'],
    ['an empty token', 'github', 'github.com', { token: '   ' }, 'Enter a token.'],
    ['a Jira access with no email', 'jira', 'acme.atlassian.net', { token: 'x' }, 'Enter the email of your Jira account.']
  ] as const)('refuses %s and saves nothing', async (_name, kind, host, cred, error) => {
    expect(await c.saveAccess(kind, host, cred)).toEqual({ ok: false, error })
    expect(env.whoAmI).not.toHaveBeenCalled()
    expect(readdirSync(env.folder)).toEqual([])
  })

  it('does not save a token that the service refuses', async () => {
    env.whoAmI.mockRejectedValue(new Error('401 Unauthorized'))
    const r = await c.saveAccess('github', 'github.com', { token: 'bad' })
    expect(r).toEqual({ ok: false, error: 'That token did not work: 401 Unauthorized' })
    expect(readdirSync(env.folder)).toEqual([])
    expect(c.getCredential('github', 'github.com')).toBeNull()
  })

  it('does not save a token when the computer has no secure place for it', async () => {
    env.encryption = false
    const r = await c.saveAccess('github', 'github.com', { token: 'x' })
    expect(r.ok).toBe(false)
    expect(readdirSync(env.folder)).toEqual([])
  })

  it('names the account that the service gives, by kind', async () => {
    env.whoAmI.mockResolvedValue({ displayName: 'Jira Jane' })
    expect(await c.saveAccess('jira', 'acme.atlassian.net', { token: 't', email: 'j@example.com' })).toEqual({ ok: true, user: 'Jira Jane' })
    env.whoAmI.mockResolvedValue({})
    expect(await c.saveAccess('github', 'github.com', { token: 't' })).toEqual({ ok: true, user: 'ok' })
  })

  it('keeps every token when two saves start together, and leaves no temporary file', async () => {
    await Promise.all([
      c.saveAccess('github', 'github.com', { token: 'a' }),
      c.saveAccess('gitlab', 'gitlab.com', { token: 'b' }),
      c.saveAccess('jira', 'j.net', { token: 'c', email: 'e@x.io' })
    ])
    expect(
      c
        .listAccess()
        .map((a) => a.kind)
        .sort()
    ).toEqual(['github', 'gitlab', 'jira'])
    expect(readdirSync(env.folder)).toEqual(['credentials.json'])
  })
})

describe('getCredential', () => {
  it('gives nothing for a host with no access', () => {
    expect(c.getCredential('github', 'github.com')).toBeNull()
  })

  it('gives nothing when the token cannot be decrypted', async () => {
    writeFileSync(file(), JSON.stringify({ 'github:github.com': { enc: Buffer.from('garbage').toString('base64') } }))
    expect(c.getCredential('github', 'github.com')).toBeNull()
  })

  it('gives nothing while encryption is not available', async () => {
    await c.saveAccess('github', 'github.com', { token: 'x' })
    env.encryption = false
    expect(c.getCredential('github', 'github.com')).toBeNull()
  })

  it('treats a file that cannot be read as empty', () => {
    writeFileSync(file(), '{ broken')
    expect(c.listAccess()).toEqual([])
  })

  describe('the test hook', () => {
    const hook = JSON.stringify({ 'github:github.com': { token: 'test-token' }, 'gitlab:gitlab.com': { token: '' } })

    it('works only when CODEDIFF_TEST is 1', () => {
      vi.stubEnv('CODEDIFF_TEST_CREDENTIALS', hook)
      expect(c.getCredential('github', 'github.com')).toBeNull()
      vi.stubEnv('CODEDIFF_TEST', '1')
      expect(c.getCredential('github', 'github.com')).toEqual({ token: 'test-token' })
    })

    it('ignores an entry with no token and a value that is not JSON', () => {
      vi.stubEnv('CODEDIFF_TEST', '1')
      vi.stubEnv('CODEDIFF_TEST_CREDENTIALS', hook)
      expect(c.getCredential('gitlab', 'gitlab.com')).toBeNull()
      vi.stubEnv('CODEDIFF_TEST_CREDENTIALS', '{ not json')
      expect(c.getCredential('github', 'github.com')).toBeNull()
    })

    it('feeds the list of accesses too', () => {
      vi.stubEnv('CODEDIFF_TEST', '1')
      vi.stubEnv('CODEDIFF_TEST_CREDENTIALS', hook)
      expect(c.listAccess().map((a) => a.kind)).toEqual(['github', 'gitlab'])
    })
  })
})

describe('removeAccess', () => {
  it('removes one access and keeps the others', async () => {
    await c.saveAccess('github', 'github.com', { token: 'a' })
    await c.saveAccess('gitlab', 'gitlab.com', { token: 'b' })
    await c.removeAccess('github', 'GitHub.com')
    expect(c.listAccess()).toEqual([{ kind: 'gitlab', host: 'gitlab.com' }])
    expect(JSON.parse(readFileSync(file(), 'utf8'))).not.toHaveProperty(['github:github.com'])
  })

  it('does nothing when no access is saved', async () => {
    await expect(c.removeAccess('github', 'github.com')).resolves.toBeUndefined()
    expect(readdirSync(env.folder)).toEqual([])
  })

  it('never replaces a file that cannot be read, so a damaged file does not wipe the tokens', async () => {
    writeFileSync(file(), '{ damaged')
    await expect(c.removeAccess('github', 'github.com')).rejects.toThrow()
    expect(readFileSync(file(), 'utf8')).toBe('{ damaged')
  })

  it('goes on after a removal failed', async () => {
    mkdirSync(file())
    await expect(c.removeAccess('github', 'github.com')).rejects.toThrow()
    rmSync(file(), { recursive: true })
    await c.saveAccess('github', 'github.com', { token: 'a' })
    await c.removeAccess('github', 'github.com')
    expect(c.listAccess()).toEqual([])
  })
})

describe('installCredentialStore', () => {
  it('lets the REST transport find a saved token', async () => {
    await c.saveAccess('gitlab', 'gitlab.com', { token: 'glpat' })
    c.installCredentialStore()
    expect(c.credentialFor('gitlab', 'gitlab.com')).toEqual({ token: 'glpat' })
    expect(c.credentialFor('gitlab', 'other.example.org')).toBeNull()
  })

  it('gives the issues the first saved Jira site, and none when there is none', async () => {
    const { jiraSiteOf } = await import('../src/main/services/issues')
    c.installCredentialStore()
    expect(jiraSiteOf()).toBeNull()
    await c.saveAccess('jira', 'acme.atlassian.net', { token: 'jt', email: 'me@example.com' })
    expect(jiraSiteOf()).toBe('acme.atlassian.net')
  })
})
