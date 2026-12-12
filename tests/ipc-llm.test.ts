import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  state: {} as { llm?: object },
  write: vi.fn(),
  getConfig: vi.fn(),
  setConfig: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) } }))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state, writeAppState: (p: object) => world.write(p) }))
vi.mock('../src/main/processes/llm', () => ({ getLlmConfig: () => world.getConfig(), setLlmConfig: (c: object) => world.setConfig(c) }))

const { applySavedLlmConfig, registerLlmHandlers } = await import('../src/main/ipc/llm')

beforeEach(() => {
  world.handlers.clear()
  world.state = {}
  world.write.mockReset().mockResolvedValue(undefined)
  world.getConfig.mockReset().mockReturnValue({ tool: 'claude' })
  world.setConfig.mockReset()
  allowApp()
  registerLlmHandlers()
})

describe('applySavedLlmConfig', () => {
  it('applies the saved choice at start', async () => {
    world.state = { llm: { tool: 'codex' } }
    await applySavedLlmConfig()
    expect(world.setConfig).toHaveBeenCalledWith({ tool: 'codex' })
  })

  it('leaves the default when nothing is saved', async () => {
    await applySavedLlmConfig()
    expect(world.setConfig).not.toHaveBeenCalled()
  })
})

describe('llm:get and llm:set', () => {
  it('gives the current choice', async () => {
    expect(await invoke(world.handlers, CH.llmGet)).toEqual({ tool: 'claude' })
  })

  it('applies a choice and saves it for the next start', async () => {
    expect(await invoke(world.handlers, CH.llmSet, { tool: 'codex', codexModels: { opus: 'gpt-x' } })).toEqual({ ok: true, value: true })
    expect(world.setConfig).toHaveBeenCalledWith({ tool: 'codex', codexModels: { opus: 'gpt-x' } })
    expect(world.write).toHaveBeenCalledWith({ llm: { tool: 'codex', codexModels: { opus: 'gpt-x' } } })
  })

  it('takes a custom command, and refuses one with no command', async () => {
    const custom = { name: 'Mine', command: 'mine', args: ['--x'] }
    expect(await invoke(world.handlers, CH.llmSet, { tool: 'custom', custom })).toEqual({ ok: true, value: true })
    for (const bad of [undefined, { ...custom, command: '   ' }]) {
      expect(await invoke(world.handlers, CH.llmSet, { tool: 'custom', custom: bad })).toEqual({ ok: false, error: 'Enter the command of the tool.' })
    }
    expect(world.setConfig).toHaveBeenCalledTimes(1)
    expect(world.write).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a tool that is not known', { tool: 'gpt' }],
    ['a command that is too long', { tool: 'custom', custom: { name: 'n', command: 'c'.repeat(501), args: [] } }],
    ['more than 50 arguments', { tool: 'custom', custom: { name: 'n', command: 'c', args: Array.from({ length: 51 }, () => 'a') } }],
    ['a model name that is too long', { tool: 'codex', codexModels: { opus: 'm'.repeat(101) } }]
  ])('refuse %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.llmSet, arg)).rejects.toThrow()
    expect(world.setConfig).not.toHaveBeenCalled()
  })
})
