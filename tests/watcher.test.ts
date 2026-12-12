import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRef } from '../src/shared/provider'

const gate: { release: (v: unknown) => void; calls: number } = { release: () => undefined, calls: 0 }
const info = vi.fn()

vi.mock('../src/main/services/review-context', () => ({
  reviewMrs: vi.fn(
    () =>
      new Promise((resolve) => {
        gate.calls++
        gate.release = resolve
      })
  )
}))
vi.mock('../src/main/clients/forge', () => ({
  readInfo: (...a: unknown[]) => info(...a),
  readApprovals: vi.fn(),
  readThreads: vi.fn()
}))

const { startWatch, stopWatch } = await import('../src/main/services/watcher')

const ref: ChangeRef = { provider: 'github', host: 'github.com', project: 'a/b', iid: 1 } as ChangeRef
const ok = { ok: true, value: new Map([['a/b!1', { ref }]]) }

afterEach(() => {
  stopWatch('r')
  vi.useRealTimers()
  info.mockReset()
  gate.calls = 0
})

describe('watcher start and stop', () => {
  it('a stop that comes while the start waits ends that watch', async () => {
    vi.useFakeTimers()
    vi.stubEnv('CODEDIFF_TEST', '1')
    vi.stubEnv('CODEDIFF_WATCH_MS', '100')
    info.mockResolvedValue({ diffRefs: { head: 'x' }, state: 'merged', draft: false, userNotesCount: 0, updatedAt: '' })
    const started = startWatch('root', 'r', { 'a/b!1': 'x' }, () => undefined)
    stopWatch('r') // arrives during the wait
    gate.release(ok)
    await started
    await vi.advanceTimersByTimeAsync(1000)
    expect(info).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('a second start stops the first one, so only one watch polls', async () => {
    vi.useFakeTimers()
    vi.stubEnv('CODEDIFF_TEST', '1')
    vi.stubEnv('CODEDIFF_WATCH_MS', '100')
    info.mockResolvedValue({ diffRefs: { head: 'x' }, state: 'merged', draft: false, userNotesCount: 0, updatedAt: '' })
    const first = startWatch('root', 'r', { 'a/b!1': 'x' }, () => undefined)
    const releaseFirst = gate.release
    const second = startWatch('root', 'r', { 'a/b!1': 'x' }, () => undefined)
    releaseFirst(ok)
    gate.release(ok)
    await Promise.all([first, second])
    await vi.advanceTimersByTimeAsync(150)
    expect(info).toHaveBeenCalledTimes(1) // one watch, one read per round
    vi.unstubAllEnvs()
  })
})
