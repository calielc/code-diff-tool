import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const folder = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({ app: { getPath: () => folder.path } }))

const { dropUiPrefs, flushUiPrefs, readUiPrefs, setUiPref } = await import('../src/main/services/ui-prefs')
const file = (): string => join(folder.path, 'ui-prefs.json')

beforeEach(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'cd-uiprefs-'))
})
afterEach(() => rmSync(folder.path, { recursive: true, force: true }))

describe('readUiPrefs', () => {
  it('is empty when there is no file', async () => {
    expect(await readUiPrefs()).toEqual({})
  })

  it('is empty for a file that cannot be read as settings', async () => {
    writeFileSync(file(), 'nope')
    expect(await readUiPrefs()).toEqual({})
    writeFileSync(file(), JSON.stringify({ scopes: 'wrong' }))
    expect(await readUiPrefs()).toEqual({})
  })

  it('leaves out a scope that has the wrong shape and keeps the others', async () => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: 1, scopes: { home: { tab: 'mine' }, broken: [1, 2], alsoBroken: 'x' } }))
    expect(await readUiPrefs()).toEqual({ home: { tab: 'mine' } })
  })
})

describe('setUiPref and dropUiPrefs', () => {
  it('saves one setting of a scope and keeps the others of that scope', async () => {
    await setUiPref('home', 'tab', 'mine')
    await setUiPref('home', 'sort', { key: 'name' })
    expect(await readUiPrefs()).toEqual({ home: { tab: 'mine', sort: { key: 'name' } } })
    expect(JSON.parse(readFileSync(file(), 'utf8')).schemaVersion).toBe(1)
  })

  it('keeps a scope apart from another scope', async () => {
    await setUiPref('review:a', 'tab', 'diff')
    await setUiPref('review:b', 'tab', 'issues')
    expect(await readUiPrefs()).toEqual({ 'review:a': { tab: 'diff' }, 'review:b': { tab: 'issues' } })
  })

  it('forgets a whole scope', async () => {
    await setUiPref('review:a', 'tab', 'diff')
    await setUiPref('home', 'tab', 'mine')
    await dropUiPrefs('review:a')
    expect(await readUiPrefs()).toEqual({ home: { tab: 'mine' } })
    await dropUiPrefs('never-there')
    expect(await readUiPrefs()).toEqual({ home: { tab: 'mine' } })
  })

  it('keeps every change when writes start together, and leaves no temporary file', async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => setUiPref('home', `k${i}`, i)))
    expect(Object.keys((await readUiPrefs())['home'] ?? {})).toHaveLength(8)
    expect(readdirSync(folder.path)).toEqual(['ui-prefs.json'])
  })

  it('goes on after a write failed', async () => {
    rmSync(folder.path, { recursive: true, force: true })
    writeFileSync(folder.path, 'a file where the folder should be')
    await expect(setUiPref('home', 'a', 1)).rejects.toThrow()
    rmSync(folder.path)
    await expect(setUiPref('home', 'a', 1)).resolves.toBeUndefined()
    expect(await readUiPrefs()).toEqual({ home: { a: 1 } })
  })
})

describe('flushUiPrefs', () => {
  it('resolves only when a write that was asked for is on disk', async () => {
    void setUiPref('home', 'reviewsSearch', 'et')
    await flushUiPrefs()
    expect(JSON.parse(readFileSync(file(), 'utf8')).scopes.home.reviewsSearch).toBe('et')
  })
})
