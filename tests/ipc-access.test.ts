import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  save: vi.fn(),
  remove: vi.fn(),
  resetGithub: vi.fn(),
  resetGitlab: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) } }))
vi.mock('../src/main/services/credentials', () => ({
  saveAccess: (...a: unknown[]) => world.save(...a),
  removeAccess: (...a: unknown[]) => world.remove(...a)
}))
vi.mock('../src/main/clients/github', () => ({ resetViewerCache: () => world.resetGithub() }))
vi.mock('../src/main/clients/gitlab', () => ({ resetViewerCache: () => world.resetGitlab() }))

const { registerAccessHandlers } = await import('../src/main/ipc/access')

beforeEach(() => {
  world.handlers.clear()
  world.save.mockReset().mockResolvedValue({ ok: true, user: 'ann' })
  world.remove.mockReset().mockResolvedValue(undefined)
  world.resetGithub.mockReset()
  world.resetGitlab.mockReset()
  allowApp()
  registerAccessHandlers()
})

describe('access:save', () => {
  it('saves the access, and gives the window the account name and never the token', async () => {
    const r = await invoke(world.handlers, CH.accessSave, { kind: 'jira', host: 'acme.atlassian.net', token: 'secret', email: 'me@example.com' })
    expect(world.save).toHaveBeenCalledWith('jira', 'acme.atlassian.net', { token: 'secret', email: 'me@example.com' })
    expect(r).toEqual({ ok: true, value: 'ann' })
    expect(JSON.stringify(r)).not.toContain('secret')
  })

  it('gives the error text when the token is refused', async () => {
    world.save.mockResolvedValue({ ok: false, error: 'That token did not work' })
    expect(await invoke(world.handlers, CH.accessSave, { kind: 'github', host: 'github.com', token: 'bad' })).toEqual({
      ok: false,
      error: 'That token did not work'
    })
  })

  it('forgets the account of the host, because a new token may belong to another account', async () => {
    await invoke(world.handlers, CH.accessSave, { kind: 'github', host: 'github.com', token: 't' })
    expect(world.resetGithub).toHaveBeenCalledTimes(1)
    expect(world.resetGitlab).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a kind that is not known', { kind: 'bitbucket', host: 'h', token: 't' }],
    ['an empty host', { kind: 'github', host: '', token: 't' }],
    ['a host that is too long', { kind: 'github', host: 'h'.repeat(254), token: 't' }],
    ['an empty token', { kind: 'github', host: 'h', token: '' }],
    ['a token that is too long', { kind: 'github', host: 'h', token: 't'.repeat(4097) }],
    ['an email that is too long', { kind: 'jira', host: 'h', token: 't', email: 'e'.repeat(321) }]
  ])('refuses %s, and saves nothing', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.accessSave, arg)).rejects.toThrow()
    expect(world.save).not.toHaveBeenCalled()
  })
})

describe('access:remove', () => {
  it('removes the access and forgets the accounts', async () => {
    await invoke(world.handlers, CH.accessRemove, { kind: 'gitlab', host: 'gitlab.com' })
    expect(world.remove).toHaveBeenCalledWith('gitlab', 'gitlab.com')
    expect(world.resetGithub).toHaveBeenCalledTimes(1)
    expect(world.resetGitlab).toHaveBeenCalledTimes(1)
  })

  it('refuses a kind that is not known', async () => {
    await expect(invoke(world.handlers, CH.accessRemove, { kind: 'x', host: 'h' })).rejects.toThrow()
    expect(world.remove).not.toHaveBeenCalled()
  })
})
