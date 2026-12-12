import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const folder = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({ app: { getPath: () => folder.path } }))

const { readAppState, writeAppState } = await import('../src/main/services/app-state')
const file = (): string => join(folder.path, 'app-state.json')

beforeEach(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'cd-appstate-'))
})
afterEach(() => rmSync(folder.path, { recursive: true, force: true }))

describe('readAppState', () => {
  it('gives the defaults when the file is not there', async () => {
    const state = await readAppState()
    expect(state).toMatchObject({
      schemaVersion: 1,
      firstRunDone: false,
      reopenLastReview: true,
      recentReviews: [],
      homeSort: { key: 'lastOpened', dir: 'desc' }
    })
  })

  it('gives the defaults for a file that is not JSON, or has the wrong shape', async () => {
    writeFileSync(file(), '{ not json')
    expect((await readAppState()).firstRunDone).toBe(false)
    writeFileSync(file(), JSON.stringify({ schemaVersion: 'one' }))
    expect((await readAppState()).recentReviews).toEqual([])
  })

  it('ignores a file from a newer version', async () => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: 2, workspaceRoot: '/newer' }))
    expect((await readAppState()).workspaceRoot).toBeUndefined()
  })

  it('reads what was saved and keeps keys that it does not know', async () => {
    writeFileSync(file(), JSON.stringify({ schemaVersion: 1, workspaceRoot: '/w', theme: 'nord', futureKey: { a: 1 } }))
    expect(await readAppState()).toMatchObject({ workspaceRoot: '/w', theme: 'nord', futureKey: { a: 1 } })
  })
})

describe('writeAppState', () => {
  it('creates the folder and the file, and returns the new state', async () => {
    folder.path = join(folder.path, 'not-yet')
    const next = await writeAppState({ workspaceRoot: '/w' })
    expect(next.workspaceRoot).toBe('/w')
    expect(JSON.parse(readFileSync(file(), 'utf8')).workspaceRoot).toBe('/w')
    rmSync(folder.path, { recursive: true, force: true })
    mkdirSync(folder.path, { recursive: true })
  })

  it('merges a patch into what is saved and leaves no temporary file', async () => {
    await writeAppState({ workspaceRoot: '/w', theme: 'nord' })
    await writeAppState({ theme: 'dracula' })
    expect(await readAppState()).toMatchObject({ workspaceRoot: '/w', theme: 'dracula' })
    expect(readdirSync(folder.path)).toEqual(['app-state.json'])
  })

  it('keeps every change when two writes start together', async () => {
    await Promise.all([writeAppState({ workspaceRoot: '/w' }), writeAppState({ theme: 'nord' }), writeAppState({ lastReview: 'r1' })])
    expect(await readAppState()).toMatchObject({ workspaceRoot: '/w', theme: 'nord', lastReview: 'r1' })
  })

  it('does not replace a file that is there and cannot be read', async () => {
    // A directory with the name of the file cannot be read as text, and it is not a missing file.
    mkdirSync(file())
    await expect(writeAppState({ theme: 'nord' })).rejects.toThrow()
    expect(readdirSync(folder.path)).toEqual(['app-state.json'])
  })

  it('goes on writing after a write failed', async () => {
    mkdirSync(file())
    await expect(writeAppState({ theme: 'nord' })).rejects.toThrow()
    rmSync(file(), { recursive: true })
    await expect(writeAppState({ theme: 'nord' })).resolves.toMatchObject({ theme: 'nord' })
  })
})
