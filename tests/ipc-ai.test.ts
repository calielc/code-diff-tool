import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  windows: [] as { isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } }[],
  aiState: vi.fn(),
  startRun: vi.fn(),
  stopRun: vi.fn(),
  subscribed: [] as ((slug: string) => void)[],
  sessionSubscribed: [] as ((slug: string) => void)[],
  session: undefined as { root: string } | undefined,
  writePicks: vi.fn(),
  state: {} as { skillsFolder?: string },
  writeState: vi.fn(),
  dialog: vi.fn(),
  windowOf: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  BrowserWindow: { getAllWindows: () => world.windows, fromWebContents: (...a: unknown[]) => world.windowOf(...a) },
  dialog: { showOpenDialog: (...a: unknown[]) => world.dialog(...a) }
}))
vi.mock('../src/main/services/ai-runs', () => ({
  aiState: (...a: unknown[]) => world.aiState(...a),
  startRun: (...a: unknown[]) => world.startRun(...a),
  stopRun: (...a: unknown[]) => world.stopRun(...a),
  subscribeAi: (cb: (slug: string) => void) => world.subscribed.push(cb)
}))
vi.mock('../src/main/services/session', () => ({
  sessionOf: () => world.session,
  onSessionChange: (cb: (slug: string) => void) => world.sessionSubscribed.push(cb)
}))
vi.mock('../src/main/services/skills', () => ({ writePicks: (...a: unknown[]) => world.writePicks(...a), readPicks: vi.fn() }))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state, writeAppState: (p: object) => world.writeState(p) }))

const { registerAiHandlers } = await import('../src/main/ipc/ai')

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const start = { slug: 'rev', kind: 'review', skill: 'p/review-code', model: 'sonnet', effort: null, withoutIssues: [] }

beforeEach(() => {
  world.handlers.clear()
  world.windows = []
  world.subscribed.length = 0
  world.sessionSubscribed.length = 0
  world.session = { root: '/ws' }
  world.state = {}
  for (const fn of [world.aiState, world.startRun, world.stopRun, world.writePicks, world.writeState, world.dialog, world.windowOf]) fn.mockReset()
  world.aiState.mockResolvedValue({ context: 'ready' })
  world.startRun.mockResolvedValue({ ok: true, value: {} })
  world.dialog.mockResolvedValue({ canceled: false, filePaths: ['/skills'] })
  world.windowOf.mockReturnValue({ id: 1 })
  allowApp()
  registerAiHandlers()
})

describe('ai:get, ai:start and ai:stop', () => {
  it('gives the state of the review', async () => {
    expect(await invoke(world.handlers, CH.aiGet, 'rev')).toEqual({ context: 'ready' })
    expect(world.aiState).toHaveBeenCalledWith('rev')
  })

  it('starts a run with what the window asked', async () => {
    await invoke(world.handlers, CH.aiStart, start)
    expect(world.startRun).toHaveBeenCalledWith(start)
  })

  it('stops a run of a kind', async () => {
    await invoke(world.handlers, CH.aiStop, { slug: 'rev', kind: 'ac' })
    expect(world.stopRun).toHaveBeenCalledWith('rev', 'ac')
  })

  it.each([
    ['a kind that does not exist', CH.aiStart, { ...start, kind: 'other' }],
    ['a model name that is too long', CH.aiStart, { ...start, model: 'm'.repeat(21) }],
    ['more than 100 issues to leave out', CH.aiStart, { ...start, withoutIssues: Array.from({ length: 101 }, () => 'PROJ') }],
    ['a skill that is too long', CH.aiStart, { ...start, skill: 's'.repeat(301) }],
    ['a stop with a bad slug', CH.aiStop, { slug: '../x', kind: 'review' }]
  ])('refuse %s', async (_name, channel, arg) => {
    await expect(invoke(world.handlers, channel, arg)).rejects.toThrow()
    expect(world.startRun).not.toHaveBeenCalled()
    expect(world.stopRun).not.toHaveBeenCalled()
  })
})

describe('ai:picks', () => {
  const picks = { slug: 'rev', skill: 'p/review-code', model: 'opus', acModel: 'haiku', acEffort: 'low' }

  it('saves the picks in the review and gives the new state', async () => {
    expect(await invoke(world.handlers, CH.aiPicks, picks)).toEqual({ context: 'ready' })
    expect(world.writePicks).toHaveBeenCalledWith('/ws', { skill: 'p/review-code', model: 'opus', acModel: 'haiku', acEffort: 'low' })
  })

  it('saves nothing when the review is not open, and still gives the state', async () => {
    world.session = undefined
    await invoke(world.handlers, CH.aiPicks, picks)
    expect(world.writePicks).not.toHaveBeenCalled()
    expect(world.aiState).toHaveBeenCalledWith('rev')
  })

  it('takes empty picks', async () => {
    await invoke(world.handlers, CH.aiPicks, { slug: 'rev', skill: null, model: null, acModel: null, acEffort: null })
    expect(world.writePicks).toHaveBeenCalledWith('/ws', { skill: null, model: null, acModel: null, acEffort: null })
  })
})

describe('ai:pickSkills', () => {
  const pick = (): Promise<unknown> => invoke(world.handlers, CH.aiPickSkills, 'rev', pageEvent({ sender: {} }))

  it('saves the folder that the user picks in the dialog and gives the state with it', async () => {
    world.state = { skillsFolder: '/skills' }
    await pick()
    expect(world.dialog).toHaveBeenCalledWith({ id: 1 }, expect.objectContaining({ properties: ['openDirectory'] }))
    expect(world.writeState).toHaveBeenCalledWith({ skillsFolder: '/skills' })
    expect(world.aiState).toHaveBeenLastCalledWith('rev', '/skills')
  })

  it('opens the dialog with no window when the sender has none', async () => {
    world.windowOf.mockReturnValue(null)
    await pick()
    expect(world.dialog.mock.calls[0]).toHaveLength(1)
  })

  it('changes nothing when the dialog is cancelled or no folder is chosen', async () => {
    world.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    await pick()
    world.dialog.mockResolvedValue({ canceled: false, filePaths: [] })
    await pick()
    expect(world.writeState).not.toHaveBeenCalled()
    expect(world.aiState).toHaveBeenLastCalledWith('rev')
  })

  it('takes the folder of a test instead of the dialog, only under the test flag', async () => {
    vi.stubEnv('CODEDIFF_TEST_PICK_SKILLS', '/forced')
    await pick()
    expect(world.dialog).toHaveBeenCalledTimes(1) // CODEDIFF_TEST is not 1, so the variable is ignored
    vi.stubEnv('CODEDIFF_TEST', '1')
    await pick()
    expect(world.dialog).toHaveBeenCalledTimes(1)
    expect(world.writeState).toHaveBeenLastCalledWith({ skillsFolder: '/forced' })
    vi.unstubAllEnvs()
  })
})

describe('the push to the windows', () => {
  it('tells every window that is not closed when a run or a session changes', async () => {
    const open = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } }
    world.windows = [open, closed]

    world.subscribed[0]?.('rev')
    world.sessionSubscribed[0]?.('other')
    await settle()

    expect(open.webContents.send.mock.calls).toEqual([
      [CH.aiChanged, { slug: 'rev', state: { context: 'ready' } }],
      [CH.aiChanged, { slug: 'other', state: { context: 'ready' } }]
    ])
    expect(closed.webContents.send).not.toHaveBeenCalled()
  })

  it('listens to both the runs and the sessions, once each', () => {
    expect(world.subscribed).toHaveLength(1)
    expect(world.sessionSubscribed).toHaveLength(1)
  })
})
