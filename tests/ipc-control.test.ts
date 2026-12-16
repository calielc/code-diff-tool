import { mkdtempSync, rmSync } from 'node:fs'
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

const { makeRelay, registerControlHandlers, controlWanted } = await import('../src/main/ipc/control')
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
