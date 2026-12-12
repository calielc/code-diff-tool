import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import type { LaunchArgs } from '../src/shared/launch'
import { allowApp, invoke, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  windows: [] as { isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } }[],
  registerPick: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  BrowserWindow: { getAllWindows: () => world.windows }
}))
vi.mock('../src/main/ipc/issues', () => ({ registerPick: (paths: string[]) => world.registerPick(paths) }))

const { receiveLaunch, registerLaunchHandlers } = await import('../src/main/ipc/launch')

let dir = ''
const file = (name: string, text = 'spec'): string => {
  const path = join(dir, name)
  writeFileSync(path, text)
  return path
}
const args = (specs: string[] = []): LaunchArgs => ({
  id: 'PROJ-1',
  title: 'Login fix',
  mrs: ['https://github.com/a/b/pull/1'],
  issues: ['PROJ-1'],
  specs
})
const take = (): Promise<unknown> => invoke(world.handlers, CH.launchTake)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'codediff-launch-'))
  world.handlers.clear()
  world.windows = []
  world.registerPick.mockReset().mockReturnValue('pick-token')
  allowApp()
  registerLaunchHandlers()
  await take() // forget a request that an earlier test left
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('receiveLaunch', () => {
  it('ignores a call with no arguments', async () => {
    await receiveLaunch(null)
    expect(await take()).toBeNull()
  })

  it('keeps the request for the window, with no specs when it names none', async () => {
    await receiveLaunch(args())
    expect(await take()).toEqual({ id: 'PROJ-1', title: 'Login fix', mrs: ['https://github.com/a/b/pull/1'], issues: ['PROJ-1'], specs: null, review: '' })
    expect(world.registerPick).not.toHaveBeenCalled()
  })

  it('gives the window a one-time token and the file names, never the paths', async () => {
    const a = file('a.md')
    const b = file('B.HTML')
    await receiveLaunch(args([a, b]))
    expect(world.registerPick).toHaveBeenCalledWith([a, b])
    const request = (await take()) as { specs: { pick: string; names: string[] } }
    expect(request.specs).toEqual({ pick: 'pick-token', names: ['a.md', 'B.HTML'] })
    expect(JSON.stringify(request)).not.toContain(dir)
  })

  it.each([
    ['a relative path', 'notes.md'],
    ['a file of a kind that a review does not read', 'script.sh'],
    ['a file that does not exist', 'missing.md'],
    ['a folder', 'folder.md']
  ])('skips %s', async (_name, name) => {
    mkdirSync(join(dir, 'folder.md'))
    writeFileSync(join(dir, 'script.sh'), 'x')
    const path = name === 'notes.md' ? name : join(dir, name)
    await receiveLaunch(args([path]))
    expect(world.registerPick).not.toHaveBeenCalled()
    expect(((await take()) as { specs: unknown }).specs).toBeNull()
  })

  it('keeps only the files that pass, and tells the windows that are not closed', async () => {
    const open = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } }
    world.windows = [open, closed]
    const good = file('good.txt')

    await receiveLaunch(args([good, join(dir, 'nope.md')]))

    expect(world.registerPick).toHaveBeenCalledWith([good])
    expect(open.webContents.send).toHaveBeenCalledWith(CH.launchNew)
    expect(closed.webContents.send).not.toHaveBeenCalled()
  })

  it('replaces an earlier request that the window has not taken', async () => {
    await receiveLaunch(args())
    await receiveLaunch({ ...args(), id: 'PROJ-2' })
    expect(((await take()) as { id: string }).id).toBe('PROJ-2')
  })
})

describe('launch:take', () => {
  it('gives the request once, and then nothing', async () => {
    await receiveLaunch(args())
    expect(await take()).not.toBeNull()
    expect(await take()).toBeNull()
  })
})
