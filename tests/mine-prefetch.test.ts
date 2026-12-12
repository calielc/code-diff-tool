import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MineItem, MineResult } from '../src/shared/my-changes'

const world = vi.hoisted(() => ({
  access: [] as { kind: string; host: string }[],
  fetchMine: vi.fn(),
  warm: vi.fn()
}))
vi.mock('../src/main/services/credentials', () => ({ listAccess: () => world.access }))
vi.mock('../src/main/clients/my-changes', () => ({ fetchMine: (...a: unknown[]) => world.fetchMine(...a) }))
vi.mock('../src/main/clients/snapshots', () => ({ snapshots: { get: (...a: unknown[]) => world.warm(...a) } }))

const { prefetchMine, takePrefetchedMine } = await import('../src/main/services/mine-prefetch')

const item = (n: number, updatedAt: string): MineItem => ({ url: `https://github.com/a/b/pull/${n}`, updatedAt }) as MineItem
const answer = (items: MineItem[], errors: MineResult['errors'] = []): MineResult => ({ items, errors, viewers: {}, hasAccess: true })
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(async () => {
  await takePrefetchedMine() // forget what an earlier test held
  world.access = [{ kind: 'github', host: 'github.com' }]
  world.fetchMine.mockReset().mockResolvedValue(answer([]))
  world.warm.mockReset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('prefetchMine', () => {
  it('does nothing when no GitLab or GitHub access is saved, and leaves Jira out', async () => {
    world.access = [{ kind: 'jira', host: 'acme.atlassian.net' }]
    prefetchMine()
    expect(world.fetchMine).not.toHaveBeenCalled()
    expect(await takePrefetchedMine()).toBeNull()
  })

  it('is turned off by a test, and the switch is ignored outside the test flag', async () => {
    vi.stubEnv('CODEDIFF_NO_PREFETCH', '1')
    prefetchMine()
    expect(world.fetchMine).toHaveBeenCalledTimes(1) // CODEDIFF_TEST is not 1, so the switch does nothing
    await takePrefetchedMine()

    vi.stubEnv('CODEDIFF_TEST', '1')
    prefetchMine()
    expect(world.fetchMine).toHaveBeenCalledTimes(1)
    expect(await takePrefetchedMine()).toBeNull()
  })

  it('reads the open part for each access, and warms the details of the 30 newest changes', async () => {
    world.access = [
      { kind: 'github', host: 'github.com' },
      { kind: 'gitlab', host: 'gitlab.com' },
      { kind: 'jira', host: 'j.net' }
    ]
    const items = Array.from({ length: 35 }, (_, i) => item(i, new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString()))
    world.fetchMine.mockResolvedValue(answer(items))

    prefetchMine()
    await settle()

    expect(world.fetchMine).toHaveBeenCalledWith(
      [
        { provider: 'github', host: 'github.com' },
        { provider: 'gitlab', host: 'gitlab.com' }
      ],
      expect.any(Number),
      'open'
    )
    expect(world.warm).toHaveBeenCalledTimes(30)
    expect(world.warm.mock.calls[0]?.[0]).toBe(items[34]?.url) // the newest first
    expect(world.warm.mock.calls.some((c) => c[0] === items[4]?.url)).toBe(false) // the five oldest are left
  })
})

describe('takePrefetchedMine', () => {
  it('gives nothing when no prefetch ran', async () => {
    expect(await takePrefetchedMine()).toBeNull()
  })

  it('gives the answer once', async () => {
    const result = answer([item(1, '2026-12-01T00:00:00Z')])
    world.fetchMine.mockResolvedValue(result)
    prefetchMine()
    expect(await takePrefetchedMine()).toBe(result)
    expect(await takePrefetchedMine()).toBeNull()
  })

  it('gives nothing when a host failed, so the window reads the lists itself', async () => {
    world.fetchMine.mockResolvedValue(answer([], [{ host: 'github.com', error: 'down' }]))
    prefetchMine()
    expect(await takePrefetchedMine()).toBeNull()
  })

  it('gives nothing when the answer is older than a minute', async () => {
    vi.useFakeTimers()
    world.fetchMine.mockResolvedValue(answer([]))
    prefetchMine()
    vi.advanceTimersByTime(60_001)
    expect(await takePrefetchedMine()).toBeNull()
  })
})
