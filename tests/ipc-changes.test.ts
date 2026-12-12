import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  access: [] as { kind: string; host: string }[],
  prefetched: vi.fn(),
  fetchMine: vi.fn(),
  snapshots: { get: vi.fn(), drop: vi.fn() },
  submitByUrls: vi.fn(),
  submitReview: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) } }))
vi.mock('../src/main/services/credentials', () => ({ listAccess: () => world.access }))
vi.mock('../src/main/services/mine-prefetch', () => ({ takePrefetchedMine: () => world.prefetched() }))
vi.mock('../src/main/clients/my-changes', () => ({ fetchMine: (...a: unknown[]) => world.fetchMine(...a) }))
vi.mock('../src/main/clients/snapshots', () => ({ snapshots: world.snapshots }))
vi.mock('../src/main/clients/submit-by-url', () => ({ submitByUrls: (...a: unknown[]) => world.submitByUrls(...a) }))
vi.mock('../src/main/clients/writes', () => ({ submitReview: (...a: unknown[]) => world.submitReview(...a) }))

const { registerChangesHandlers } = await import('../src/main/ipc/changes')

beforeEach(() => {
  world.handlers.clear()
  world.access = [
    { kind: 'github', host: 'github.com' },
    { kind: 'jira', host: 'acme.atlassian.net' },
    { kind: 'gitlab', host: 'gitlab.com' }
  ]
  world.prefetched.mockReset().mockResolvedValue(null)
  world.fetchMine.mockReset().mockResolvedValue({ items: [], errors: [], viewers: {}, hasAccess: true })
  world.snapshots.get.mockReset().mockResolvedValue({ ok: true })
  world.snapshots.drop.mockReset()
  world.submitByUrls.mockReset().mockResolvedValue({ ok: true, value: {} })
  allowApp()
  registerChangesHandlers()
})

describe('changes:mine', () => {
  it('reads the lists of every saved forge access and leaves Jira out', async () => {
    await invoke(world.handlers, CH.changesMine, 'all')
    expect(world.fetchMine).toHaveBeenCalledWith(
      [
        { provider: 'github', host: 'github.com' },
        { provider: 'gitlab', host: 'gitlab.com' }
      ],
      expect.any(Number),
      'all'
    )
  })

  it('uses the prefetched open part once, and does not read the forge then', async () => {
    const early = { items: [], errors: [], viewers: {}, hasAccess: true }
    world.prefetched.mockResolvedValueOnce(early)
    expect(await invoke(world.handlers, CH.changesMine, 'open')).toBe(early)
    expect(world.fetchMine).not.toHaveBeenCalled()
  })

  it('reads the open part itself when nothing was prefetched', async () => {
    await invoke(world.handlers, CH.changesMine, 'open')
    expect(world.prefetched).toHaveBeenCalledTimes(1)
    expect(world.fetchMine).toHaveBeenCalledTimes(1)
  })

  it('never takes the prefetch for the closed part, or for no scope', async () => {
    await invoke(world.handlers, CH.changesMine, 'closed')
    await invoke(world.handlers, CH.changesMine, undefined)
    expect(world.prefetched).not.toHaveBeenCalled()
    expect(world.fetchMine).toHaveBeenCalledTimes(2)
  })

  it('refuses a scope that does not exist', async () => {
    await expect(invoke(world.handlers, CH.changesMine, 'everything')).rejects.toThrow()
    expect(world.fetchMine).not.toHaveBeenCalled()
  })
})

describe('changes:snapshot and changes:dropSnapshots', () => {
  it('reads one change by its url and updated time', async () => {
    await invoke(world.handlers, CH.changesSnapshot, { url: 'https://github.com/a/b/pull/1', updatedAt: '2026-12-01T00:00:00Z' })
    expect(world.snapshots.get).toHaveBeenCalledWith('https://github.com/a/b/pull/1', '2026-12-01T00:00:00Z')
  })

  it.each([
    ['a url that is too long', { url: 'x'.repeat(2049), updatedAt: 't' }],
    ['a missing updated time', { url: 'u' }]
  ])('refuses %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.changesSnapshot, arg)).rejects.toThrow()
    expect(world.snapshots.get).not.toHaveBeenCalled()
  })

  it('forgets the snapshots of the urls, up to 1000', async () => {
    await invoke(world.handlers, CH.changesDropSnapshots, { urls: ['a', 'b'] })
    expect(world.snapshots.drop).toHaveBeenCalledWith(['a', 'b'])
    await expect(invoke(world.handlers, CH.changesDropSnapshots, { urls: Array.from({ length: 1001 }, () => 'u') })).rejects.toThrow()
  })
})

describe('changes:submit', () => {
  const request = { approve: ['https://github.com/a/b/pull/1'], unapprove: [], requestChanges: [], summaries: {}, ready: [], draft: [] }

  it('hands the request to the actions by url, with the saved accesses and the snapshots as its parts', async () => {
    // Act
    await invoke(world.handlers, CH.changesSubmit, request)

    // Assert
    const [deps, req] = world.submitByUrls.mock.calls[0] as [
      {
        submit: (i: object, r: Map<string, unknown>) => unknown
        hasAccess: (r: { provider: string; host: string }) => boolean
        dropSnapshots: (u: string[]) => void
      },
      unknown
    ]
    expect(req).toEqual(request)
    expect(deps.hasAccess({ provider: 'github', host: 'github.com' })).toBe(true)
    expect(deps.hasAccess({ provider: 'github', host: 'other.example.org' })).toBe(false)
    expect(deps.hasAccess({ provider: 'jira', host: 'acme.atlassian.net' })).toBe(true) // the list has the Jira site, and the check is by kind and host only
    deps.dropSnapshots(['u'])
    expect(world.snapshots.drop).toHaveBeenCalledWith(['u'])
    const refs = new Map()
    deps.submit({ approve: [] }, refs)
    expect(world.submitReview).toHaveBeenCalledWith({ slug: '', approve: [] }, refs)
  })

  it.each([
    ['more than 100 urls in a list', { ...request, approve: Array.from({ length: 101 }, () => 'u') }],
    ['a summary that is too long', { ...request, summaries: { u: 'x'.repeat(65_537) } }],
    ['a missing list', { approve: [] }]
  ])('refuses %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.changesSubmit, arg)).rejects.toThrow()
    expect(world.submitByUrls).not.toHaveBeenCalled()
  })

  it('takes the optional list of changes to reopen', async () => {
    await invoke(world.handlers, CH.changesSubmit, { ...request, reopen: ['https://github.com/a/b/pull/2'] })
    expect(world.submitByUrls).toHaveBeenCalledTimes(1)
  })
})
