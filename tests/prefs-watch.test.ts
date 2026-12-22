import { describe, expect, it, vi } from 'vitest'

const set = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../src/renderer/api', () => ({ api: { prefs: { get: async () => ({}), set } } }))

const { applyPref, readPref, watchPref } = await import('../src/renderer/prefs')

describe('watchPref and applyPref', () => {
  it('tells a watcher of the same setting, saves the value, and stops after the unsubscribe', () => {
    const seen: unknown[] = []
    const off = watchPref('home', 'tab', (v) => seen.push(v))
    applyPref('home', 'tab', 'owned')
    expect(seen).toEqual(['owned'])
    expect(set).toHaveBeenCalledWith('home', 'tab', 'owned')
    expect(readPref('home', 'tab', (v) => v)).toBe('owned')
    off()
    applyPref('home', 'tab', 'reviewer')
    expect(seen).toEqual(['owned'])
  })

  it('does not tell a watcher of another setting', () => {
    const seen: unknown[] = []
    const off = watchPref('home', 'filters', (v) => seen.push(v))
    applyPref('home', 'tab', 'owned')
    expect(seen).toEqual([])
    off()
  })
})
