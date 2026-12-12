import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// The registered handlers, so a test can call them as the main process would.
const handlers = vi.hoisted(() => new Map<string, (event: unknown, raw: unknown) => unknown>())
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: (event: unknown, raw: unknown) => unknown) => handlers.set(channel, fn) } }))

const { handle, isAppUrl, setAppOrigins } = await import('../src/main/ipc/guard')

const from = (url: string | undefined): unknown => ({ senderFrame: url === undefined ? null : { url } })

describe('isAppUrl', () => {
  beforeEach(() => setAppOrigins(['file:///app/out/renderer/index.html', 'http://localhost:5173']))

  it('accepts the page itself and a path under the dev server', () => {
    expect(isAppUrl('file:///app/out/renderer/index.html')).toBe(true)
    expect(isAppUrl('http://localhost:5173')).toBe(true)
    expect(isAppUrl('http://localhost:5173/index.html')).toBe(true)
  })

  it('refuses another page, a look-alike host and a missing url', () => {
    expect(isAppUrl('https://evil.example/')).toBe(false)
    expect(isAppUrl('http://localhost:51730/')).toBe(false)
    expect(isAppUrl('http://localhost:5173.evil.example/')).toBe(false)
    expect(isAppUrl('file:///other/index.html')).toBe(false)
    expect(isAppUrl(undefined)).toBe(false)
    expect(isAppUrl('')).toBe(false)
  })

  it('refuses everything while no origin is set', () => {
    setAppOrigins([])
    expect(isAppUrl('http://localhost:5173')).toBe(false)
  })
})

describe('handle', () => {
  beforeEach(() => {
    handlers.clear()
    setAppOrigins(['http://localhost:5173'])
  })

  it('checks the sender frame before it reads the argument', async () => {
    const fn = vi.fn()
    handle('t:a', z.string(), fn)
    await expect(handlers.get('t:a')?.(from('https://evil.example/'), 'x')).rejects.toThrow('Refused: t:a was called from an unknown page.')
    await expect(handlers.get('t:a')?.(from(undefined), 'x')).rejects.toThrow('Refused')
    expect(fn).not.toHaveBeenCalled()
  })

  it('passes a valid argument and the event to the handler', async () => {
    const fn = vi.fn((arg: string) => `got ${arg}`)
    handle('t:b', z.string(), fn)
    const event = from('http://localhost:5173/')
    expect(await handlers.get('t:b')?.(event, 'x')).toBe('got x')
    expect(fn).toHaveBeenCalledWith('x', event)
  })

  it('rejects an argument that fails its schema and does not call the handler', async () => {
    const fn = vi.fn()
    handle('t:c', z.object({ n: z.number() }), fn)
    await expect(handlers.get('t:c')?.(from('http://localhost:5173/'), { n: 'one' })).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
  })

  it('takes no argument when the schema is null', async () => {
    const fn = vi.fn((arg: undefined) => arg)
    handle('t:d', null, fn)
    expect(await handlers.get('t:d')?.(from('http://localhost:5173/'), 'ignored')).toBeUndefined()
  })
})
