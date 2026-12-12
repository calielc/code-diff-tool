import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  state: {} as Record<string, unknown>,
  write: vi.fn(),
  checkTools: vi.fn(),
  candidate: vi.fn(),
  isDirectory: vi.fn(),
  scanClones: vi.fn(),
  repoFacts: vi.fn(),
  avatars: vi.fn(),
  dialog: vi.fn(),
  windowOf: vi.fn(),
  clipboard: vi.fn(),
  openExternal: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  app: { getPath: () => '/userdata' },
  BrowserWindow: { fromWebContents: (...a: unknown[]) => world.windowOf(...a) },
  clipboard: { writeText: (t: string) => world.clipboard(t) },
  dialog: { showOpenDialog: (...a: unknown[]) => world.dialog(...a) },
  shell: { openExternal: (u: string) => world.openExternal(u) }
}))
vi.mock('node:os', async (original) => ({ ...(await original<object>()), homedir: () => '/home/me' }))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state, writeAppState: (p: object) => world.write(p) }))
vi.mock('../src/main/services/tools', () => ({ checkTools: (...a: unknown[]) => world.checkTools(...a), findRootCandidate: () => world.candidate() }))
vi.mock('../src/main/services/workspace', () => ({ isDirectory: (p: string) => world.isDirectory(p), scanClones: (...a: unknown[]) => world.scanClones(...a) }))
vi.mock('../src/main/clients/git', () => ({ repoFacts: (d: string) => world.repoFacts(d) }))
vi.mock('../src/main/services/avatars', () => ({ getAvatars: (...a: unknown[]) => world.avatars(...a) }))

const { registerAppHandlers } = await import('../src/main/ipc/app')

beforeEach(() => {
  world.handlers.clear()
  world.state = { workspaceRoot: '/code' }
  world.write.mockReset().mockResolvedValue(undefined)
  world.checkTools.mockReset().mockResolvedValue({ rows: [], ready: true })
  world.candidate.mockReset().mockResolvedValue('/home/me/code')
  world.isDirectory.mockReset().mockResolvedValue(true)
  world.scanClones.mockReset().mockResolvedValue([{ dir: '/code/app' }])
  world.repoFacts.mockReset().mockResolvedValue({ dir: '/code/app' })
  world.avatars.mockReset().mockResolvedValue({})
  world.dialog.mockReset().mockResolvedValue({ canceled: false, filePaths: ['/picked'] })
  world.windowOf.mockReset().mockReturnValue({ id: 1 })
  world.clipboard.mockReset()
  world.openExternal.mockReset().mockResolvedValue(undefined)
  allowApp()
  registerAppHandlers()
})
afterEach(() => vi.unstubAllEnvs())

describe('reading the state', () => {
  it('checks the tools against the saved root, again by default', async () => {
    await invoke(world.handlers, CH.checkTools)
    await invoke(world.handlers, CH.checkTools, false)
    await invoke(world.handlers, CH.checkTools, true)
    expect(world.checkTools.mock.calls).toEqual([
      ['/code', true],
      ['/code', false],
      ['/code', true]
    ])
  })

  it('gives the saved state and the root candidate', async () => {
    expect(await invoke(world.handlers, CH.getState)).toBe(world.state)
    expect(await invoke(world.handlers, CH.findRootCandidate)).toBe('/home/me/code')
  })
})

describe('setRoot', () => {
  it('saves a folder that holds a clone', async () => {
    expect(await invoke(world.handlers, CH.setRoot, '/code')).toEqual({ ok: true, value: '/code' })
    expect(world.write).toHaveBeenCalledWith({ workspaceRoot: '/code' })
  })

  it('refuses a folder that is not there, and saves nothing', async () => {
    world.isDirectory.mockResolvedValue(false)
    expect(await invoke(world.handlers, CH.setRoot, '/nope')).toEqual({ ok: false, error: 'The folder /nope was not found.' })
    expect(world.write).not.toHaveBeenCalled()
  })

  it('refuses a folder with no clone that has an origin remote', async () => {
    world.scanClones.mockResolvedValue([])
    expect(await invoke(world.handlers, CH.setRoot, '/empty')).toEqual({ ok: false, error: 'No git repositories with an origin remote were found in /empty.' })
    expect(world.write).not.toHaveBeenCalled()
  })

  it('refuses an empty path', async () => {
    await expect(invoke(world.handlers, CH.setRoot, '')).rejects.toThrow()
  })
})

describe('chooseRoot', () => {
  it('opens the folder dialog on the saved root, and saves the folder that is picked', async () => {
    const r = await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))
    expect(world.dialog).toHaveBeenCalledWith({ id: 1 }, expect.objectContaining({ defaultPath: '/code', properties: ['openDirectory'] }))
    expect(r).toEqual({ ok: true, value: '/picked' })
    expect(world.write).toHaveBeenCalledWith({ workspaceRoot: '/picked' })
  })

  it('starts from the candidate, and then the home folder, when no root is saved', async () => {
    world.state = {}
    await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))
    expect(world.dialog.mock.calls[0]?.[1]).toMatchObject({ defaultPath: '/home/me/code' })
    world.candidate.mockResolvedValue(null)
    await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))
    expect(world.dialog.mock.calls[1]?.[1]).toMatchObject({ defaultPath: '/home/me' })
  })

  it('opens the dialog with no window when the sender has none', async () => {
    world.windowOf.mockReturnValue(null)
    await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))
    expect(world.dialog.mock.calls[0]).toHaveLength(1)
  })

  it('gives null, and saves nothing, when the dialog is cancelled', async () => {
    world.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))).toBeNull()
    world.dialog.mockResolvedValue({ canceled: false, filePaths: [] })
    expect(await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))).toBeNull()
    expect(world.write).not.toHaveBeenCalled()
  })

  it('shows the error and saves nothing when the folder is not a valid root', async () => {
    world.scanClones.mockResolvedValue([])
    expect(await invoke(world.handlers, CH.chooseRoot, undefined, pageEvent({ sender: {} }))).toMatchObject({ ok: false })
    expect(world.write).not.toHaveBeenCalled()
  })
})

describe('local folders', () => {
  it('inspects a folder, and gives the error of git when it fails', async () => {
    expect(await invoke(world.handlers, CH.localInspect, '/code/app')).toEqual({ ok: true, value: { dir: '/code/app' } })
    world.repoFacts.mockRejectedValue(new Error('not a repository'))
    expect(await invoke(world.handlers, CH.localInspect, '/code/app')).toEqual({ ok: false, error: 'not a repository' })
    world.repoFacts.mockRejectedValue('plain')
    expect(await invoke(world.handlers, CH.localInspect, '/code/app')).toEqual({ ok: false, error: 'plain' })
  })

  it('refuses an empty folder name and one that is too long', async () => {
    await expect(invoke(world.handlers, CH.localInspect, '')).rejects.toThrow()
    await expect(invoke(world.handlers, CH.localInspect, 'x'.repeat(4001))).rejects.toThrow()
  })

  it('picks a folder in the dialog and inspects it', async () => {
    expect(await invoke(world.handlers, CH.localPick, undefined, pageEvent({ sender: {} }))).toEqual({ ok: true, value: { dir: '/code/app' } })
    expect(world.repoFacts).toHaveBeenCalledWith('/picked')
  })

  it('gives null when the dialog is cancelled, and the error when git fails', async () => {
    world.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await invoke(world.handlers, CH.localPick, undefined, pageEvent({ sender: {} }))).toBeNull()
    world.dialog.mockResolvedValue({ canceled: false, filePaths: ['/picked'] })
    world.repoFacts.mockRejectedValue(new Error('broken'))
    expect(await invoke(world.handlers, CH.localPick, undefined, pageEvent({ sender: {} }))).toEqual({ ok: false, error: 'broken' })
  })

  it('takes the folder of a test instead of the dialog, only under the test flag', async () => {
    vi.stubEnv('CODEDIFF_TEST_PICK_FOLDER', '/forced')
    await invoke(world.handlers, CH.localPick, undefined, pageEvent({ sender: {} }))
    expect(world.repoFacts).toHaveBeenLastCalledWith('/picked') // the variable is ignored while CODEDIFF_TEST is not 1
    vi.stubEnv('CODEDIFF_TEST', '1')
    world.dialog.mockClear()
    await invoke(world.handlers, CH.localPick, undefined, pageEvent({ sender: {} }))
    expect(world.repoFacts).toHaveBeenLastCalledWith('/forced')
    expect(world.dialog).not.toHaveBeenCalled()
  })
})

describe('small actions', () => {
  it('reads the avatars into the folder of the app', async () => {
    await invoke(world.handlers, CH.peopleAvatars, ['https://a/1.png'])
    expect(world.avatars).toHaveBeenCalledWith(['https://a/1.png'], join('/userdata', 'avatars'))
    await expect(
      invoke(
        world.handlers,
        CH.peopleAvatars,
        Array.from({ length: 201 }, () => 'u')
      )
    ).rejects.toThrow()
  })

  it('copies a text of up to 10000 characters', async () => {
    await invoke(world.handlers, CH.copyText, 'hello')
    expect(world.clipboard).toHaveBeenCalledWith('hello')
    await expect(invoke(world.handlers, CH.copyText, 'x'.repeat(10_001))).rejects.toThrow()
  })
})

describe('openExternal', () => {
  it('opens an https link', async () => {
    expect(await invoke(world.handlers, CH.openExternal, 'https://github.com/a/b')).toEqual({ ok: true, value: true })
    expect(world.openExternal).toHaveBeenCalledWith('https://github.com/a/b')
  })

  it.each([['http://example.com/'], ['file:///etc/passwd'], ['javascript:alert(1)'], ['ftp://host/x']])('does not open %s', async (url) => {
    expect(await invoke(world.handlers, CH.openExternal, url)).toEqual({ ok: false, error: 'Only https links can be opened.' })
    expect(world.openExternal).not.toHaveBeenCalled()
  })

  it('refuses text that is not a url', async () => {
    await expect(invoke(world.handlers, CH.openExternal, 'not a url')).rejects.toThrow()
    expect(world.openExternal).not.toHaveBeenCalled()
  })
})
