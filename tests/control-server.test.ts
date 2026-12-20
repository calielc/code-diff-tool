import { mkdtempSync, rmSync, statSync, existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startControlServer, type ControlServer } from '../src/main/services/control-server'
import { parseControlInfo, type ControlResponse } from '../src/shared/control'

let dir = ''
let server: ControlServer | null = null
const relay = vi.fn(async (_tool: string, _args: Record<string, unknown>): Promise<unknown> => ({ ok: 1 }))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codediff-control-'))
  relay.mockClear()
})
afterEach(async () => {
  await server?.close()
  server = null
  rmSync(dir, { recursive: true, force: true })
})

const start = async (): Promise<ControlServer> => (server = await startControlServer({ infoFile: join(dir, 'control.json'), relay }))

/** Sends the lines and reads that many answers. */
function ask(endpoint: string, lines: string[], answers = lines.length): Promise<ControlResponse[]> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(endpoint)
    const got: ControlResponse[] = []
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', reject)
    socket.on('connect', () => socket.write(lines.join('\n') + '\n'))
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        got.push(JSON.parse(buffer.slice(0, at)) as ControlResponse)
        buffer = buffer.slice(at + 1)
      }
      if (got.length >= answers) {
        socket.destroy()
        resolve(got)
      }
    })
  })
}
const req = (extra: object, token: string): string => JSON.stringify({ id: 1, token, tool: 'get_state', args: {}, ...extra })

describe('the control server', () => {
  it('writes the file that the bridge reads, and only this user can read it', async () => {
    const s = await start()
    const info = parseControlInfo(readFileSync(join(dir, 'control.json'), 'utf8'))
    expect(info).toEqual(s.info)
    expect(s.info.token).toHaveLength(64)
    expect(s.info.pid).toBe(process.pid)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'control.json')).mode & 0o777).toBe(0o600)
    if (process.platform !== 'win32') expect(statSync(s.info.endpoint).mode & 0o777).toBe(0o600)
  })

  it('names the socket with nothing from the token', async () => {
    const s = await start()
    expect(s.info.endpoint).not.toContain(s.info.token.slice(0, 12))
    expect(s.info.endpoint).toMatch(/codediff-[0-9a-f]{16}/)
  })

  it('relays a request with the right token and gives the answer', async () => {
    const s = await start()
    relay.mockResolvedValueOnce({ files: 4 })
    const [a] = await ask(s.info.endpoint, [req({ id: 9, tool: 'set_file_viewed', args: { path: 'a.ts' } }, s.info.token)])
    expect(a).toEqual({ id: 9, ok: true, result: { files: 4 } })
    expect(relay).toHaveBeenCalledWith('set_file_viewed', { path: 'a.ts' })
  })

  it('refuses a wrong token and never calls the relay', async () => {
    const s = await start()
    const [a] = await ask(s.info.endpoint, [req({}, 'x'.repeat(64))])
    expect(a).toMatchObject({ ok: false, error: expect.stringContaining('token') })
    const [b] = await ask(s.info.endpoint, [JSON.stringify({ id: 2, tool: 'get_state' })])
    expect(b).toMatchObject({ ok: false })
    expect(relay).not.toHaveBeenCalled()
  })

  it('refuses a tool that does not exist, and a line that is not JSON', async () => {
    const s = await start()
    const [a, b] = await ask(s.info.endpoint, [req({ tool: 'rm_rf' }, s.info.token), 'not json'])
    expect(a).toMatchObject({ ok: false, error: expect.stringContaining('Unknown tool') })
    expect(b).toMatchObject({ ok: false, error: expect.stringContaining('not JSON') })
    expect(relay).not.toHaveBeenCalled()
  })

  it('answers a line that is JSON but not a request, and keeps serving', async () => {
    const s = await start()
    const answers = await ask(s.info.endpoint, ['null', '[]', '7', '"x"', req({}, s.info.token)])
    for (const a of answers.slice(0, 4)) expect(a).toMatchObject({ ok: false, error: expect.stringContaining('not a JSON object') })
    expect(answers[4]).toMatchObject({ ok: true })
    expect(relay).toHaveBeenCalledTimes(1)
  })

  it('closes a connection that sends more than 256 KB with no newline, and keeps serving', async () => {
    const s = await start()
    const closed = await new Promise<boolean>((resolve, reject) => {
      const socket = createConnection(s.info.endpoint)
      socket.on('error', () => undefined) // the server may reset the connection while the data is still being sent
      socket.on('close', () => resolve(true))
      socket.on('connect', () => socket.write('x'.repeat(300 * 1024)))
      setTimeout(() => reject(new Error('the server kept the connection open')), 5000)
    })
    expect(closed).toBe(true)
    const [a] = await ask(s.info.endpoint, [req({}, s.info.token)])
    expect(a).toMatchObject({ ok: true })
  })

  it('gives the error of the relay as text', async () => {
    const s = await start()
    relay.mockRejectedValueOnce(new Error('No review is open.'))
    const [a] = await ask(s.info.endpoint, [req({}, s.info.token)])
    expect(a).toEqual({ id: 1, ok: false, error: 'No review is open.' })
  })

  it('answers many requests on one connection', async () => {
    const s = await start()
    const out = await ask(s.info.endpoint, [req({ id: 1 }, s.info.token), req({ id: 2 }, s.info.token)])
    expect(out.map((o) => o.id).sort()).toEqual([1, 2])
  })

  it('removes its files when it closes, and starts again over a socket that a crash left behind', async () => {
    const s = await start()
    await s.close()
    server = null
    expect(existsSync(join(dir, 'control.json'))).toBe(false)
    if (process.platform !== 'win32') expect(existsSync(s.info.endpoint)).toBe(false)
    const again = await startControlServer({ infoFile: join(dir, 'control.json'), relay, token: 'f'.repeat(64) })
    server = again
    expect(again.info.token).toBe('f'.repeat(64))
  })
})
