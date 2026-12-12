import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({ handlers: new Map() as Handlers, start: vi.fn(), cancel: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) } }))
vi.mock('../src/main/services/chat', () => ({
  startChat: (...a: unknown[]) => world.start(...a),
  cancelChat: (...a: unknown[]) => world.cancel(...a)
}))

const { registerChatHandlers } = await import('../src/main/ipc/chat')

const request = { kind: 'review', slug: 'rev', session: 's1', resume: false, model: 'sonnet', prompt: 'Why?' }

/** A window: its `once` keeps the listeners, so a test can close the window. */
const senderOf = (): { sender: object; close: () => void; listeners: (() => void)[]; sent: unknown[]; destroyed: { value: boolean } } => {
  const listeners: (() => void)[] = []
  const sent: unknown[] = []
  const destroyed = { value: false }
  const sender = {
    isDestroyed: () => destroyed.value,
    send: (_c: string, e: unknown) => sent.push(e),
    once: (_e: string, fn: () => void) => listeners.push(fn)
  }
  return { sender, close: () => listeners.forEach((fn) => fn()), listeners, sent, destroyed }
}

beforeEach(() => {
  world.handlers.clear()
  world.start.mockReset().mockImplementation(async () => ({ ok: true, value: { id: crypto.randomUUID() } }))
  world.cancel.mockReset()
  allowApp()
  registerChatHandlers()
})

describe('chat:start', () => {
  it('starts a turn, and sends its events to the window until the window is gone', async () => {
    const w = senderOf()
    let emit: (e: unknown) => void = () => undefined
    world.start.mockImplementation(async (_req: unknown, onEvent: (e: unknown) => void) => {
      emit = onEvent
      return { ok: true, value: { id: 'c1' } }
    })

    expect(await invoke(world.handlers, CH.chatStart, request, pageEvent({ sender: w.sender }))).toEqual({ ok: true, value: { id: 'c1' } })
    emit({ type: 'delta' })
    w.destroyed.value = true
    emit({ type: 'late' })

    expect(w.sent).toEqual([{ type: 'delta' }])
  })

  it('stops the chats of a window that closes, with one listener for the whole window', async () => {
    const w = senderOf()
    world.start
      .mockResolvedValueOnce({ ok: true, value: { id: 'c1' } })
      .mockResolvedValueOnce({ ok: true, value: { id: 'c2' } })
      .mockResolvedValueOnce({ ok: true, value: { id: 'c3' } })

    for (let i = 0; i < 3; i++) await invoke(world.handlers, CH.chatStart, request, pageEvent({ sender: w.sender }))
    expect(w.listeners).toHaveLength(1)
    w.close()

    expect(world.cancel.mock.calls.map((c) => c[0])).toEqual(['c1', 'c2', 'c3'])
  })

  it('keeps the chats of another window apart', async () => {
    const one = senderOf()
    const two = senderOf()
    world.start.mockResolvedValueOnce({ ok: true, value: { id: 'a' } }).mockResolvedValueOnce({ ok: true, value: { id: 'b' } })
    await invoke(world.handlers, CH.chatStart, request, pageEvent({ sender: one.sender }))
    await invoke(world.handlers, CH.chatStart, request, pageEvent({ sender: two.sender }))

    one.close()

    expect(world.cancel.mock.calls.map((c) => c[0])).toEqual(['a'])
  })

  it('adds no listener when the turn did not start', async () => {
    const w = senderOf()
    world.start.mockResolvedValue({ ok: false, error: 'no context' })
    expect(await invoke(world.handlers, CH.chatStart, request, pageEvent({ sender: w.sender }))).toEqual({ ok: false, error: 'no context' })
    expect(w.listeners).toHaveLength(0)
  })

  it('takes a chat about one line, with the change and the commit', async () => {
    const w = senderOf()
    await invoke(world.handlers, CH.chatStart, { ...request, kind: 'line', mr: 'a/b!1', sha: 'a'.repeat(40) }, pageEvent({ sender: w.sender }))
    expect(world.start).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a slug with a slash', { ...request, slug: '../x' }],
    ['a kind that does not exist', { ...request, kind: 'other' }],
    ['a prompt that is too long', { ...request, prompt: 'x'.repeat(200_001) }],
    ['a line chat with no change', { ...request, kind: 'line' }]
  ])('refuses %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.chatStart, arg, pageEvent({ sender: senderOf().sender }))).rejects.toThrow()
    expect(world.start).not.toHaveBeenCalled()
  })
})

describe('chat:cancel', () => {
  it('stops one chat by its id', async () => {
    const id = crypto.randomUUID()
    await invoke(world.handlers, CH.chatCancel, id)
    expect(world.cancel).toHaveBeenCalledWith(id)
  })

  it('refuses an id that is not a uuid', async () => {
    await expect(invoke(world.handlers, CH.chatCancel, 'c1')).rejects.toThrow()
    expect(world.cancel).not.toHaveBeenCalled()
  })
})
