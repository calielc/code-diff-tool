import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeSnapshot } from '../src/shared/provider'

const world = vi.hoisted(() => ({
  review: { ok: true, value: { mrs: [] as object[] } } as { ok: boolean; value?: { mrs: object[] } },
  read: vi.fn()
}))
vi.mock('../src/main/services/reviews', () => ({ readReviewFile: async () => world.review }))
vi.mock('../src/main/clients/forge', () => ({ readSnapshot: (ref: unknown) => world.read(ref) }))

const { reviewStatus } = await import('../src/main/services/review-status')

const mr = (project: string, iid: number): object => ({ provider: 'github', host: 'github.com', project, iid })
const snapshot = (state: string, o: { draft?: boolean; approvedBy?: string[] } = {}): ChangeSnapshot =>
  ({ info: { state, draft: o.draft ?? false, pipeline: null }, approvals: { approvedBy: o.approvedBy ?? [] }, threads: [] }) as unknown as ChangeSnapshot

let slug = 0
beforeEach(() => {
  slug++
  world.read.mockReset()
  world.review = { ok: true, value: { mrs: [mr('a/b', slug * 100 + 1), mr('a/b', slug * 100 + 2)] } } // new numbers, so no test reads what another test kept
})
afterEach(() => vi.useRealTimers())

describe('reviewStatus', () => {
  it('is null when the review cannot be read', async () => {
    world.review = { ok: false }
    expect(await reviewStatus('/w', 'rev')).toBeNull()
    expect(world.read).not.toHaveBeenCalled()
  })

  it('sums the snapshots of the changes of the review', async () => {
    world.read.mockResolvedValueOnce(snapshot('opened', { approvedBy: ['ann'] })).mockResolvedValueOnce(snapshot('merged'))
    const status = await reviewStatus('/w', 'rev')
    expect(status).toMatchObject({ total: 2, approved: 2, unread: 0, states: { opened: 1, merged: 1 } })
  })

  it('counts a change that fails to read as unread, and the others still count', async () => {
    world.read.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(snapshot('opened'))
    expect(await reviewStatus('/w', 'rev')).toMatchObject({ unread: 1, total: 1 })
  })

  it('is null when no change can be read', async () => {
    world.read.mockRejectedValue(new Error('boom'))
    expect(await reviewStatus('/w', 'rev')).toBeNull()
  })

  it('uses a read again for 30 seconds, and reads again after that or when asked', async () => {
    vi.useFakeTimers()
    world.read.mockResolvedValue(snapshot('opened'))
    await reviewStatus('/w', 'rev')
    expect(world.read).toHaveBeenCalledTimes(2)

    await reviewStatus('/w', 'rev')
    expect(world.read).toHaveBeenCalledTimes(2) // fresh

    await reviewStatus('/w', 'rev', true)
    expect(world.read).toHaveBeenCalledTimes(4) // a poll asks for a new read

    vi.advanceTimersByTime(30_001)
    await reviewStatus('/w', 'rev')
    expect(world.read).toHaveBeenCalledTimes(6) // no longer fresh
  })

  it('keeps a failed read for the same 30 seconds', async () => {
    vi.useFakeTimers()
    world.read.mockRejectedValue(new Error('boom'))
    await reviewStatus('/w', 'rev')
    await reviewStatus('/w', 'rev')
    expect(world.read).toHaveBeenCalledTimes(2)
  })
})
