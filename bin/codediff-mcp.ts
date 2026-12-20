// The MCP bridge of Code Diff Tool. An MCP client such as Claude Code starts it and talks to it over stdin and stdout.
// It finds the running app through `control.json` in the data folder, and sends each tool call to the app over the local socket.
// Run it with: node bin/codediff-mcp.ts (Node 22.18 or later). It needs no build and no package.
import { createConnection } from 'node:net'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { handleRpc, parseControlInfo, APP_DATA_NAME, CONTROL_FILE, type ControlResponse } from '../src/shared/control.ts'

const REQUEST_TIMEOUT_MS = 20_000
const NOT_RUNNING =
  'Code Diff Tool is not running with the control interface on. Start the app, then choose Settings > Allow Claude to control this window (MCP) in its menu.'

/** The data folder of the app. `CODEDIFF_CONTROL_FILE` replaces the whole path of `control.json`, for tests and for a data folder that was moved. */
function infoPath(): string {
  const override = process.env['CODEDIFF_CONTROL_FILE']
  if (override) return override
  const name = APP_DATA_NAME
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name, CONTROL_FILE)
  if (process.platform === 'win32') return join(process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming'), name, CONTROL_FILE)
  return join(process.env['XDG_CONFIG_HOME'] ?? join(homedir(), '.config'), name, CONTROL_FILE)
}

let nextId = 0

/** One request to the app: connect, send one line, read one line, close. A new connection each time keeps the bridge simple and survives an app restart. */
async function callApp(tool: string, args: Record<string, unknown>): Promise<unknown> {
  const info = parseControlInfo(await readFile(infoPath(), 'utf8').catch(() => ''))
  if (!info) throw new Error(NOT_RUNNING)
  const id = ++nextId
  return new Promise((resolve, reject) => {
    const socket = createConnection(info.endpoint)
    let buffer = ''
    const timer = setTimeout(() => finish(new Error('The app did not answer in time.')), REQUEST_TIMEOUT_MS)
    const finish = (err: Error | null, value?: unknown): void => {
      clearTimeout(timer)
      socket.destroy()
      if (err) reject(err)
      else resolve(value)
    }
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(JSON.stringify({ id, token: info.token, tool, args }) + '\n'))
    socket.on('error', (e: NodeJS.ErrnoException) => finish(new Error(e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? NOT_RUNNING : e.message)))
    socket.on('close', () => finish(new Error('The app closed the connection with no answer.')))
    socket.on('data', (chunk: string) => {
      buffer += chunk
      const at = buffer.indexOf('\n')
      if (at < 0) return
      let res: ControlResponse
      try {
        res = JSON.parse(buffer.slice(0, at)) as ControlResponse
      } catch {
        finish(new Error('The app sent an answer that is not JSON.'))
        return
      }
      finish(res.ok ? null : new Error(res.error), res.ok ? res.result : undefined)
    })
  })
}

const lines = createInterface({ input: process.stdin })
// The calls that wait for an answer from the app. A client that closes stdin right after a request still gets the answer.
let pending = 0
let inputClosed = false
const exitWhenDone = (): void => {
  if (inputClosed && pending === 0) process.exit(0)
}
lines.on('line', (line) => {
  if (line.trim() === '') return
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
    return
  }
  pending++
  void handleRpc(message, callApp)
    .then((answer) => {
      if (answer) process.stdout.write(JSON.stringify(answer) + '\n')
    })
    .finally(() => {
      pending--
      exitWhenDone()
    })
})
// A client that closes stdin is done, so the bridge ends when the last answer is written.
lines.on('close', () => {
  inputClosed = true
  exitWhenDone()
})
