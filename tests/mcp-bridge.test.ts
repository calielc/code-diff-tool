import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startControlServer, type ControlServer } from '../src/main/services/control-server'

// These tests start the real bridge (`bin/codediff-mcp.ts`) as a child process and talk to it as an MCP client does: JSON lines over stdin and stdout.

let dir = ''
let server: ControlServer | null = null
const relay = vi.fn(async (_tool: string, _args: Record<string, unknown>): Promise<unknown> => ({ screen: 'home' }))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codediff-mcp-'))
  relay.mockClear()
})
afterEach(async () => {
  await server?.close()
  server = null
  rmSync(dir, { recursive: true, force: true })
})

/** Starts the bridge, sends the messages, and reads one answer for each message that has an id. */
function talk(messages: object[], infoFile: string): Promise<Record<string, any>[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join(__dirname, '..', 'bin', 'codediff-mcp.ts')], {
      env: { ...process.env, CODEDIFF_CONTROL_FILE: infoFile },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const want = messages.filter((m) => 'id' in m).length
    const got: Record<string, any>[] = []
    let buffer = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`no answer. stderr: ${err}`))
    }, 15_000)
    child.stderr.on('data', (c: Buffer) => (err += c.toString()))
    child.stdout.on('data', (c: Buffer) => {
      buffer += c.toString()
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        got.push(JSON.parse(buffer.slice(0, at)))
        buffer = buffer.slice(at + 1)
      }
      if (got.length >= want) {
        clearTimeout(timer)
        child.kill()
        resolve(got)
      }
    })
    child.stdin.write(messages.map((m) => JSON.stringify(m)).join('\n') + '\n')
  })
}

/** Sends one request, closes stdin at once, and gives what the bridge wrote and whether it ended by itself. */
function pipeAndClose(message: object, infoFile: string): Promise<{ lines: string[]; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join(__dirname, '..', 'bin', 'codediff-mcp.ts')], {
      env: { ...process.env, CODEDIFF_CONTROL_FILE: infoFile },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let out = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('the bridge did not end after stdin closed'))
    }, 15_000)
    child.stdout.on('data', (c: Buffer) => (out += c.toString()))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ lines: out.split('\n').filter((l) => l !== ''), code })
    })
    child.stdin.end(JSON.stringify(message) + '\n')
  })
}

describe('the MCP bridge', () => {
  it('writes the answer of a request that arrives just before stdin closes, then ends', async () => {
    server = await startControlServer({ infoFile: join(dir, 'control.json'), relay })
    const r = await pipeAndClose({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_state', arguments: {} } }, join(dir, 'control.json'))
    expect(r.code).toBe(0)
    expect(r.lines).toHaveLength(1)
    const answer = JSON.parse(r.lines[0]!) as { id: number; result: { isError?: boolean; content: { text: string }[] } }
    expect(answer.id).toBe(1)
    expect(answer.result.isError).not.toBe(true)
    expect(answer.result.content[0]!.text).toContain('home')
    expect(relay).toHaveBeenCalledWith('get_state', {})
  })

  it('serves the handshake and the tool list with no app running', async () => {
    const out = await talk(
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' }
      ],
      join(dir, 'missing.json')
    )
    expect(out[0].result.serverInfo.name).toBe('code-diff-tool')
    expect(out[1].result.tools.map((t: { name: string }) => t.name)).toContain('set_commit_viewed')
  })

  it('says how to turn the interface on when the app is not running', async () => {
    const out = await talk([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_state', arguments: {} } }], join(dir, 'missing.json'))
    expect(out[0].result.isError).toBe(true)
    expect(out[0].result.content[0].text).toContain('Allow Claude to control this window')
  })

  it('runs a tool in the app through the socket, with the token from the file', async () => {
    server = await startControlServer({ infoFile: join(dir, 'control.json'), relay })
    relay.mockResolvedValueOnce({ files: 2 })
    const out = await talk(
      [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_commit_viewed', arguments: { sha: 'abcdef1234' } } }],
      join(dir, 'control.json')
    )
    expect(relay).toHaveBeenCalledWith('set_commit_viewed', { sha: 'abcdef1234' })
    expect(JSON.parse(out[0].result.content[0].text)).toEqual({ files: 2 })
  })

  it('passes the error of the app on as a tool error', async () => {
    server = await startControlServer({ infoFile: join(dir, 'control.json'), relay })
    relay.mockRejectedValueOnce(new Error('No review is open in the window.'))
    const out = await talk([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_commits', arguments: {} } }], join(dir, 'control.json'))
    expect(out[0].result).toMatchObject({ isError: true, content: [{ text: 'No review is open in the window.' }] })
  })
})
