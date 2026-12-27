import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({ handlers: new Map() as Handlers, folder: '' }))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  app: { getPath: () => world.folder },
  BrowserWindow: class {}
}))

vi.mock('../src/main/services/control-server', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/services/control-server')>()
  return { ...real, startControlServer: vi.fn(real.startControlServer) }
})

const { makeRelay, registerControlHandlers, controlWanted, applyControl, setControl, stopControl, controlRunning } = await import('../src/main/ipc/control')
const { startControlServer } = await import('../src/main/services/control-server')
const { writeAppState } = await import('../src/main/services/app-state')

type Win = Parameters<typeof makeRelay>[0] extends () => infer W ? NonNullable<W> : never
const windowWith = (send: ReturnType<typeof vi.fn>): Win => ({ webContents: { send } }) as unknown as Win

beforeEach(() => {
  world.folder = mkdtempSync(join(tmpdir(), 'codediff-ctl-'))
  world.handlers.clear()
  allowApp()
  vi.unstubAllEnvs()
})
afterEach(() => {
  rmSync(world.folder, { recursive: true, force: true })
  vi.useRealTimers()
})

describe('the on and off switch', () => {
  const win = (): Win => windowWith(vi.fn())
  const infoFile = (): string => join(world.folder, 'control.json')

  afterEach(async () => {
    await stopControl()
    vi.mocked(startControlServer).mockClear()
  })

  it('starts the server when it is turned on, writes control.json, and removes it when it is turned off', async () => {
    await setControl(true, win)
    expect(controlRunning()).toBe(true)
    expect(existsSync(infoFile())).toBe(true)
    await setControl(false, win)
    expect(controlRunning()).toBe(false)
    expect(existsSync(infoFile())).toBe(false)
  })

  it('keeps the choice in the saved state', async () => {
    await setControl(true, win)
    expect(await controlWanted()).toBe(true)
    await setControl(false, win)
    expect(await controlWanted()).toBe(false)
  })

  it('starts one server when two calls come at the same time', async () => {
    vi.stubEnv('CODEDIFF_CONTROL', '1')
    await Promise.all([applyControl(win), applyControl(win), applyControl(win)])
    expect(startControlServer).toHaveBeenCalledTimes(1)
    expect(controlRunning()).toBe(true)
  })

  it('ends with the server off when it is turned on and off at once', async () => {
    await Promise.all([setControl(true, win), setControl(false, win)])
    expect(controlRunning()).toBe(false)
    expect(existsSync(infoFile())).toBe(false)
  })

  it('turns the choice off and gives the error when the server cannot start', async () => {
    vi.mocked(startControlServer).mockRejectedValueOnce(new Error('EACCES: the temp folder is not writable'))
    const error = await setControl(true, win)
    expect(error).toContain('EACCES')
    expect(controlRunning()).toBe(false)
    expect(await controlWanted()).toBe(false)
    expect(await setControl(true, win)).toBeNull()
    expect(controlRunning()).toBe(true)
  })

  it('stops the server and removes its files', async () => {
    await setControl(true, win)
    await stopControl()
    expect(controlRunning()).toBe(false)
    expect(existsSync(infoFile())).toBe(false)
  })
})

describe('makeRelay', () => {
  it('sends the request to the window and resolves with the answer of its reply', async () => {
    const waiting = new Map()
    const send = vi.fn()
    const relay = makeRelay(() => windowWith(send), waiting)
    const pending = relay('get_state', {})
    expect(send).toHaveBeenCalledWith(CH.controlRequest, { id: 1, tool: 'get_state', args: {} })
    waiting.get(1)({ ok: true, result: { screen: 'home' } })
    expect(await pending).toEqual({ screen: 'home' })
    expect(waiting.size).toBe(0)
  })

  it('rejects with the error text of the window', async () => {
    const waiting = new Map()
    const relay = makeRelay(() => windowWith(vi.fn()), waiting)
    const pending = relay('get_state', {})
    waiting.get(1)({ ok: false, error: 'No review is open.' })
    await expect(pending).rejects.toThrow('No review is open.')
  })

  it('rejects when there is no window', async () => {
    await expect(makeRelay(() => null, new Map())('get_state', {})).rejects.toThrow('no open window')
  })

  it('rejects when the window does not answer in time, and forgets the request', async () => {
    vi.useFakeTimers()
    const waiting = new Map()
    const pending = makeRelay(() => windowWith(vi.fn()), waiting, 1000)('get_state', {})
    const check = expect(pending).rejects.toThrow('did not answer in time')
    await vi.advanceTimersByTimeAsync(1001)
    await check
    expect(waiting.size).toBe(0)
  })
})

describe('the reply channel', () => {
  it('refuses a call from a page that is not the app', async () => {
    registerControlHandlers()
    await expect(
      invoke(world.handlers, CH.controlReply, { id: 1, answer: { ok: true, result: 1 } }, pageEvent({ senderFrame: { url: 'https://evil.example/' } }))
    ).rejects.toThrow('Refused')
  })

  it('refuses a reply with the wrong shape', async () => {
    registerControlHandlers()
    await expect(invoke(world.handlers, CH.controlReply, { id: 'one', answer: {} })).rejects.toThrow()
  })

  it('accepts a good reply, also for a request that is gone', async () => {
    registerControlHandlers()
    await expect(invoke(world.handlers, CH.controlReply, { id: 99, answer: { ok: false, error: 'late' } })).resolves.toBeUndefined()
  })
})

describe('controlWanted', () => {
  it('is off until the owner turns it on, in the menu or with the environment', async () => {
    expect(await controlWanted()).toBe(false)
    await writeAppState({ control: true })
    expect(await controlWanted()).toBe(true)
    await writeAppState({ control: false })
    expect(await controlWanted()).toBe(false)
    vi.stubEnv('CODEDIFF_CONTROL', '1')
    expect(await controlWanted()).toBe(true)
  })
})
