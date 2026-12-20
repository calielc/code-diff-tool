import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { APP_DATA_NAME, handleRpc, parseControlInfo, PROMPTS, TOOLS, toolByName } from '../src/shared/control'

const call = vi.fn(async (_tool: string, _args: Record<string, unknown>): Promise<unknown> => ({ ok: true }))

describe('the data folder name', () => {
  it('is the product name that Electron builds the data folder from, so the bridge finds control.json', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { productName: string; build?: { productName?: string } }
    expect(APP_DATA_NAME).toBe(pkg.productName)
    if (pkg.build?.productName) expect(APP_DATA_NAME).toBe(pkg.build.productName)
  })
})

describe('the tool list', () => {
  it('has unique names, an object schema and a description for each tool', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length)
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(20)
      expect(t.inputSchema.type).toBe('object')
      expect(t.inputSchema.additionalProperties).toBe(false)
    }
  })

  it('marks the reading tools as read only and the changing tools as not', () => {
    expect(toolByName('get_state')?.readOnly).toBe(true)
    expect(toolByName('list_commits')?.readOnly).toBe(true)
    expect(toolByName('set_commit_viewed')?.readOnly).toBe(false)
    expect(toolByName('set_file_viewed')?.readOnly).toBe(false)
    for (const name of ['list_reviews', 'list_files', 'get_diff', 'get_file', 'list_threads']) expect(toolByName(name)?.readOnly, name).toBe(true)
    for (const name of [
      'add_draft_comment',
      'delete_draft',
      'open_file',
      'set_commits_viewed',
      'open_review',
      'add_to_review',
      'create_review',
      'set_files_viewed',
      'add_draft_comments',
      'delete_drafts',
      'set_file_filters',
      'set_change_filters'
    ])
      expect(toolByName(name)?.readOnly, name).toBe(false)
    expect(toolByName('nope')).toBeUndefined()
  })

  it('offers no tool that posts, approves or submits, until it can ask the reviewer first', () => {
    for (const t of TOOLS) expect(t.name).not.toMatch(/post|approve|submit|merge/)
  })

  it('says in the description of add_draft_comment that nothing is posted', () => {
    expect(toolByName('add_draft_comment')?.description).toContain('NOT posted')
  })
})

describe('handleRpc', () => {
  it('answers initialize with the version the client asked for when it is known', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }, call)) as {
      result: Record<string, unknown>
    }
    expect(a.result['protocolVersion']).toBe('2024-11-05')
    expect(a.result['capabilities']).toEqual({ tools: {}, prompts: {} })
  })

  it('answers initialize with the newest version when the client asks for an unknown one', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, call)) as {
      result: Record<string, unknown>
    }
    expect(a.result['protocolVersion']).toBe('2025-06-18')
  })

  it('gives no answer to a notification', async () => {
    expect(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, call)).toBeNull()
    expect(await handleRpc({ jsonrpc: '2.0', method: 'something/else' }, call)).toBeNull()
  })

  it('answers ping', async () => {
    expect(await handleRpc({ jsonrpc: '2.0', id: 7, method: 'ping' }, call)).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
  })

  it('lists the tools with the read only hint', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, call)) as {
      result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] }
    }
    expect(a.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    expect(a.result.tools.find((t) => t.name === 'get_state')?.annotations.readOnlyHint).toBe(true)
    expect(a.result.tools.find((t) => t.name === 'set_file_viewed')?.annotations.readOnlyHint).toBe(false)
  })

  it('runs a tool and gives its answer as text', async () => {
    call.mockResolvedValueOnce({ files: 3 })
    const a = (await handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'set_file_viewed', arguments: { path: 'a.ts' } } }, call)) as {
      result: { content: { text: string }[]; isError?: boolean }
    }
    expect(call).toHaveBeenCalledWith('set_file_viewed', { path: 'a.ts' })
    expect(JSON.parse(a.result.content[0].text)).toEqual({ files: 3 })
    expect(a.result.isError).toBeUndefined()
  })

  it('gives a failing tool as an error result the model can read, not as a protocol error', async () => {
    call.mockRejectedValueOnce(new Error('No review is open.'))
    const a = (await handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_state' } }, call)) as {
      result: { content: { text: string }[]; isError: boolean }
    }
    expect(a.result.isError).toBe(true)
    expect(a.result.content[0].text).toBe('No review is open.')
  })

  it('refuses an unknown tool and an unknown method, and a message that is not an object', async () => {
    expect(await handleRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'delete_everything' } }, call)).toMatchObject({
      error: { code: -32602 }
    })
    expect(await handleRpc({ jsonrpc: '2.0', id: 6, method: 'resources/list' }, call)).toMatchObject({ error: { code: -32601 } })
    expect(await handleRpc('hello', call)).toMatchObject({ error: { code: -32600 } })
  })
})

describe('prompts', () => {
  it('lists the review prompt with its optional focus', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'prompts/list' }, call)) as {
      result: { prompts: { name: string; arguments: { name: string; required: boolean }[] }[] }
    }
    expect(a.result.prompts.map((p) => p.name)).toEqual(PROMPTS.map((p) => p.name))
    expect(a.result.prompts[0]).toMatchObject({ name: 'review', arguments: [{ name: 'focus', required: false }] })
  })

  it('gives the review prompt as a user message that names the tools and forbids posting', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name: 'review', arguments: { focus: 'security' } } }, call)) as {
      result: { messages: { role: string; content: { type: string; text: string } }[] }
    }
    const text = a.result.messages[0].content.text
    expect(a.result.messages[0].role).toBe('user')
    for (const tool of ['get_state', 'list_files', 'get_diff', 'add_draft_comment', 'set_file_viewed']) expect(text).toContain(tool)
    expect(text).toContain('Focus most on: security.')
    expect(text).toContain('Do not try to post')
  })

  it('leaves the focus line out when there is none, and refuses an unknown prompt', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name: 'review' } }, call)) as {
      result: { messages: { content: { text: string } }[] }
    }
    expect(a.result.messages[0].content.text).not.toContain('Focus most on')
    expect(await handleRpc({ jsonrpc: '2.0', id: 2, method: 'prompts/get', params: { name: 'nope' } }, call)).toMatchObject({ error: { code: -32602 } })
  })

  it('names the prompts in the capabilities', async () => {
    const a = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, call)) as { result: { capabilities: Record<string, unknown> } }
    expect(a.result.capabilities).toEqual({ tools: {}, prompts: {} })
  })
})

describe('parseControlInfo', () => {
  it('reads a good file and refuses a bad one', () => {
    expect(parseControlInfo('{"endpoint":"/tmp/x.sock","token":"abc","pid":12}')).toEqual({ endpoint: '/tmp/x.sock', token: 'abc', pid: 12 })
    expect(parseControlInfo('{"endpoint":"/tmp/x.sock"}')).toBeNull()
    expect(parseControlInfo('not json')).toBeNull()
    expect(parseControlInfo('')).toBeNull()
  })
})
