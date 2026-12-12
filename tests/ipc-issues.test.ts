import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  state: { workspaceRoot: '/ws' } as { workspaceRoot?: string },
  getIssueFile: vi.fn(),
  addIssues: vi.fn(),
  addSpecFiles: vi.fn(),
  dialog: vi.fn(),
  windowOf: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  BrowserWindow: { fromWebContents: (...a: unknown[]) => world.windowOf(...a) },
  dialog: { showOpenDialog: (...a: unknown[]) => world.dialog(...a) }
}))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state }))
vi.mock('../src/main/services/issues', () => ({
  getIssueFile: (...a: unknown[]) => world.getIssueFile(...a),
  addIssues: (...a: unknown[]) => world.addIssues(...a),
  addSpecFiles: (...a: unknown[]) => world.addSpecFiles(...a)
}))

const { registerIssueHandlers, registerPick, takePick } = await import('../src/main/ipc/issues')

const NO_ROOT = { ok: false, error: 'No workspace root is set. Open Prerequisites.' }
const picker = (): Promise<unknown> => invoke(world.handlers, CH.issuesPickFiles, undefined, pageEvent({ sender: {} }))

beforeEach(() => {
  world.handlers.clear()
  world.state = { workspaceRoot: '/ws' }
  world.getIssueFile.mockReset().mockResolvedValue({ ok: true, value: '# file' })
  world.addIssues.mockReset().mockResolvedValue({ ok: true, value: { added: [] } })
  world.addSpecFiles.mockReset().mockResolvedValue({ ok: true, value: { problems: {} } })
  world.dialog.mockReset().mockResolvedValue({ canceled: false, filePaths: ['/specs/a.md', '/specs/b.txt'] })
  world.windowOf.mockReset().mockReturnValue({ id: 1 })
  allowApp()
  registerIssueHandlers()
})

describe('picks', () => {
  it('works once: a token gives its paths the first time and nothing after that', () => {
    const token = registerPick(['/a.md'])
    expect(takePick(token)).toEqual(['/a.md'])
    expect(takePick(token)).toEqual([])
  })

  it('gives nothing for a missing or unknown token, and keeps tokens apart', () => {
    expect(takePick(undefined)).toEqual([])
    expect(takePick('unknown')).toEqual([])
    const one = registerPick(['/1'])
    const two = registerPick(['/2'])
    expect(one).not.toBe(two)
    expect(takePick(two)).toEqual(['/2'])
    expect(takePick(one)).toEqual(['/1'])
  })
})

describe('issues:getFile and issues:add', () => {
  it('read through the saved root', async () => {
    expect(await invoke(world.handlers, CH.issuesGetFile, { slug: 'rev', key: 'PROJ-1' })).toEqual({ ok: true, value: '# file' })
    expect(world.getIssueFile).toHaveBeenCalledWith('/ws', 'rev', 'PROJ-1')
    await invoke(world.handlers, CH.issuesAdd, { slug: 'rev', values: ['PROJ-2', 'PROJ-3'] })
    expect(world.addIssues).toHaveBeenCalledWith('/ws', 'rev', ['PROJ-2', 'PROJ-3'])
  })

  it('say so when no root is saved', async () => {
    world.state = {}
    expect(await invoke(world.handlers, CH.issuesGetFile, { slug: 'rev', key: 'PROJ-1' })).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.issuesAdd, { slug: 'rev', values: [] })).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.issuesAddFiles, { slug: 'rev', pick: crypto.randomUUID() })).toEqual(NO_ROOT)
  })

  it.each([
    ['an empty key', CH.issuesGetFile, { slug: 'rev', key: '' }],
    ['a key that is too long', CH.issuesGetFile, { slug: 'rev', key: 'x'.repeat(121) }],
    ['more than 200 values', CH.issuesAdd, { slug: 'rev', values: Array.from({ length: 201 }, () => 'x') }],
    ['a value that is too long', CH.issuesAdd, { slug: 'rev', values: ['x'.repeat(501)] }],
    ['a slug with a slash', CH.issuesAdd, { slug: '../x', values: [] }]
  ])('refuse %s', async (_name, channel, arg) => {
    await expect(invoke(world.handlers, channel, arg)).rejects.toThrow()
    expect(world.getIssueFile).not.toHaveBeenCalled()
    expect(world.addIssues).not.toHaveBeenCalled()
  })
})

describe('issues:pickFiles', () => {
  it('opens the dialog for spec files and gives a token and the names, never the paths', async () => {
    const r = (await picker()) as { pick: string; names: string[] }
    expect(world.dialog).toHaveBeenCalledWith({ id: 1 }, expect.objectContaining({ properties: ['openFile', 'multiSelections'] }))
    expect(r.names).toEqual(['a.md', 'b.txt'])
    expect(JSON.stringify(r)).not.toContain('/specs')
    expect(takePick(r.pick)).toEqual(['/specs/a.md', '/specs/b.txt'])
  })

  it('opens the dialog with no window when the sender has none', async () => {
    world.windowOf.mockReturnValue(null)
    await picker()
    expect(world.dialog.mock.calls[0]).toHaveLength(1)
  })

  it('gives null when the dialog is cancelled or no file is chosen', async () => {
    world.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await picker()).toBeNull()
    world.dialog.mockResolvedValue({ canceled: false, filePaths: [] })
    expect(await picker()).toBeNull()
  })

  it('takes the files of a test instead of the dialog, only under the test flag', async () => {
    vi.stubEnv('CODEDIFF_TEST_PICK_FILES', JSON.stringify(['/forced/x.md']))
    await picker()
    expect(world.dialog).toHaveBeenCalledTimes(1) // CODEDIFF_TEST is not 1, so the variable is ignored
    vi.stubEnv('CODEDIFF_TEST', '1')
    const r = (await picker()) as { names: string[] }
    expect(world.dialog).toHaveBeenCalledTimes(1)
    expect(r.names).toEqual(['x.md'])
    vi.unstubAllEnvs()
  })
})

describe('issues:addFiles', () => {
  it('adds the files of a pick, once', async () => {
    const token = registerPick(['/specs/a.md'])
    await invoke(world.handlers, CH.issuesAddFiles, { slug: 'rev', pick: token })
    expect(world.addSpecFiles).toHaveBeenCalledWith('/ws', 'rev', ['/specs/a.md'])
    expect(await invoke(world.handlers, CH.issuesAddFiles, { slug: 'rev', pick: token })).toEqual({
      ok: false,
      error: 'These files were not picked in the file dialog.'
    })
    expect(world.addSpecFiles).toHaveBeenCalledTimes(1)
  })

  it('refuses a token that no dialog gave, so a path can only come from the dialog', async () => {
    expect(await invoke(world.handlers, CH.issuesAddFiles, { slug: 'rev', pick: crypto.randomUUID() })).toEqual({
      ok: false,
      error: 'These files were not picked in the file dialog.'
    })
    await expect(invoke(world.handlers, CH.issuesAddFiles, { slug: 'rev', pick: '/etc/passwd' })).rejects.toThrow()
    expect(world.addSpecFiles).not.toHaveBeenCalled()
  })
})
