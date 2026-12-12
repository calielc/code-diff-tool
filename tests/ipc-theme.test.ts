import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { SYSTEM_THEME } from '../src/shared/themes'
import { allowApp, invoke, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  folder: '',
  windows: [] as { isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } }[]
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  app: { getPath: () => world.folder },
  BrowserWindow: { getAllWindows: () => world.windows }
}))

const { currentTheme, registerThemeHandlers, setTheme } = await import('../src/main/ipc/theme')
const { writeAppState } = await import('../src/main/services/app-state')

const windowOf = (destroyed = false): (typeof world.windows)[number] => ({ isDestroyed: () => destroyed, webContents: { send: vi.fn() } })

beforeEach(() => {
  world.folder = mkdtempSync(join(tmpdir(), 'codediff-theme-'))
  world.handlers.clear()
  world.windows = []
  allowApp()
})
afterEach(() => rmSync(world.folder, { recursive: true, force: true }))

describe('currentTheme', () => {
  it('is System when nothing is saved, and when the saved id is not a theme', async () => {
    expect(await currentTheme()).toBe(SYSTEM_THEME)
    await writeAppState({ theme: 'no-such-theme' })
    expect(await currentTheme()).toBe(SYSTEM_THEME)
  })

  it('gives a saved theme', async () => {
    await writeAppState({ theme: 'nord' })
    expect(await currentTheme()).toBe('nord')
  })
})

describe('setTheme', () => {
  it('saves the theme and tells every window that is not closed', async () => {
    const open = windowOf()
    const closed = windowOf(true)
    world.windows = [open, closed]

    expect(await setTheme('dracula')).toBe('dracula')

    expect(await currentTheme()).toBe('dracula')
    expect(open.webContents.send).toHaveBeenCalledWith(CH.themeSet, 'dracula')
    expect(closed.webContents.send).not.toHaveBeenCalled()
  })

  it('saves System for an id that no theme has', async () => {
    expect(await setTheme('made-up')).toBe(SYSTEM_THEME)
    expect(await currentTheme()).toBe(SYSTEM_THEME)
  })
})

describe('the handlers', () => {
  it('give the saved theme', async () => {
    registerThemeHandlers(vi.fn())
    await writeAppState({ theme: 'gruvbox-dark' })
    expect(await invoke(world.handlers, CH.themeGet)).toBe(await currentTheme())
  })

  it('save a chosen theme, and tell the caller so it can rebuild the menu', async () => {
    const changed = vi.fn()
    registerThemeHandlers(changed)
    expect(await invoke(world.handlers, CH.themeChoose, 'nord')).toBe('nord')
    expect(changed).toHaveBeenCalledWith('nord')
    expect(await currentTheme()).toBe('nord')
  })

  it('refuse an id that is too long', async () => {
    const changed = vi.fn()
    registerThemeHandlers(changed)
    await expect(invoke(world.handlers, CH.themeChoose, 'x'.repeat(41))).rejects.toThrow()
    expect(changed).not.toHaveBeenCalled()
  })
})
