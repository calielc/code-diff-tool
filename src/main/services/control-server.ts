import { createServer, type Server, type Socket } from 'node:net'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { toolByName, type ControlInfo, type ControlRequest, type ControlResponse } from '@shared/control'

/** Runs one tool in the open window and gives its answer. It throws with a text the caller can read. */
export type Relay = (tool: string, args: Record<string, unknown>) => Promise<unknown>

export interface ControlServer {
  info: ControlInfo
  close(): Promise<void>
}

/** A request line longer than this is refused, so a bad client cannot make the app hold a huge string. */
const MAX_LINE = 256 * 1024

/** The socket path of this run. A macOS socket path is short, so it lives in the temp folder and not in the data folder. The name is random and shares nothing with the token, because anyone can list the temp folder. */
export function newEndpoint(): string {
  const name = `codediff-${randomBytes(8).toString('hex')}`
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`)
}

const sameToken = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Starts the control server. Only a client that knows the token gets an answer, and the token is in a file that only this user can read.
 * One request is one line of JSON, and its answer is one line of JSON. Nothing here knows Electron, so a test can start it with a fake relay.
 */
export async function startControlServer(opts: { infoFile: string; relay: Relay; token?: string; endpoint?: string }): Promise<ControlServer> {
  const token = opts.token ?? randomBytes(32).toString('hex')
  const endpoint = opts.endpoint ?? newEndpoint()
  const sockets = new Set<Socket>()

  const answer = async (line: string): Promise<ControlResponse> => {
    let req: Partial<ControlRequest>
    try {
      const parsed: unknown = JSON.parse(line)
      // `null`, a number, a string or a list is JSON but not a request, and `null` has no `id` to read.
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { id: 0, ok: false, error: 'The request is not a JSON object.' }
      req = parsed as Partial<ControlRequest>
    } catch {
      return { id: 0, ok: false, error: 'The request is not JSON.' }
    }
    const id = typeof req.id === 'number' ? req.id : 0
    if (typeof req.token !== 'string' || !sameToken(req.token, token)) return { id, ok: false, error: 'Refused: the token is wrong.' }
    if (typeof req.tool !== 'string' || !toolByName(req.tool)) return { id, ok: false, error: `Unknown tool: ${String(req.tool)}` }
    const args = typeof req.args === 'object' && req.args !== null && !Array.isArray(req.args) ? req.args : {}
    try {
      return { id, ok: true, result: await opts.relay(req.tool, args) }
    } catch (e) {
      return { id, ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (buffer.length > MAX_LINE) {
        socket.destroy()
        return
      }
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 1)
        if (line.trim() === '') continue
        void answer(line)
          .then((res) => {
            if (!socket.destroyed) socket.write(JSON.stringify(res) + '\n')
          })
          // A result that cannot be written as JSON must not become an unhandled rejection. The client gets a closed connection.
          .catch(() => socket.destroy())
      }
    })
  })

  // A socket file that a crashed run left behind would stop the start.
  if (process.platform !== 'win32') await rm(endpoint, { force: true })
  // The socket file is made with the umask of the process. A strict umask while it binds keeps it private from the first moment, with no gap before the chmod.
  const oldMask = process.platform === 'win32' ? null : process.umask(0o177)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(endpoint, resolve)
    })
  } finally {
    if (oldMask !== null) process.umask(oldMask)
  }
  if (process.platform !== 'win32') await chmod(endpoint, 0o600)

  const info: ControlInfo = { endpoint, token, pid: process.pid }
  await mkdir(dirname(opts.infoFile), { recursive: true })
  await writeFile(opts.infoFile, JSON.stringify(info), { mode: 0o600 })
  // `writeFile` keeps the mode of a file that was already there, so the mode is set again.
  await chmod(opts.infoFile, 0o600).catch(() => undefined)

  return {
    info,
    close: async () => {
      for (const s of sockets) s.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(opts.infoFile, { force: true })
      if (process.platform !== 'win32') await rm(endpoint, { force: true })
    }
  }
}
