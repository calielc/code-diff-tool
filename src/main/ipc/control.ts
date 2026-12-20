import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import { CH } from '@shared/channels'
import { CONTROL_FILE } from '@shared/control'
import { readAppState, writeAppState } from '../services/app-state'
import { startControlServer, type ControlServer, type Relay } from '../services/control-server'
import { handle } from './guard'

/** How long the window has to answer one request. */
export const CONTROL_TIMEOUT_MS = 15_000

type Answer = { ok: true; result: unknown } | { ok: false; error: string }

/**
 * Sends a request to the window and waits for its answer. The window is the one place that knows what is open, so it runs every tool.
 * `send` and `waiting` are parameters so a test can use them with no window.
 */
export function makeRelay(getWindow: () => BrowserWindow | null, waiting: Map<number, (a: Answer) => void>, timeoutMs = CONTROL_TIMEOUT_MS): Relay {
  let next = 0
  return (tool, args) =>
    new Promise((resolve, reject) => {
      const win = getWindow()
      if (!win) return reject(new Error('The app has no open window. Open Code Diff Tool and try again.'))
      const id = ++next
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new Error('The window did not answer in time. It may be busy or still loading.'))
      }, timeoutMs)
      waiting.set(id, (a) => {
        clearTimeout(timer)
        waiting.delete(id)
        if (a.ok) resolve(a.result)
        else reject(new Error(a.error))
      })
      win.webContents.send(CH.controlRequest, { id, tool, args })
    })
}

const answerSchema = z.object({
  id: z.number().int(),
  answer: z.union([z.object({ ok: z.literal(true), result: z.unknown() }), z.object({ ok: z.literal(false), error: z.string().max(10_000) })])
})

let server: ControlServer | null = null
const waiting = new Map<number, (a: Answer) => void>()

export function registerControlHandlers(): void {
  handle(CH.controlReply, answerSchema, ({ id, answer }) => {
    waiting.get(id)?.(answer)
  })
}

/** True when the owner turned the control interface on in the menu, or a test or a script set `CODEDIFF_CONTROL=1`. */
export async function controlWanted(): Promise<boolean> {
  return process.env['CODEDIFF_CONTROL'] === '1' || (await readAppState()).control === true
}

export const controlRunning = (): boolean => server !== null

// The start of the server is slow (it binds a socket), so two calls must not overlap. Each change of the server waits for the one before it.
let turn: Promise<unknown> = Promise.resolve()
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const result = turn.then(job)
  turn = result.catch(() => undefined)
  return result
}

/**
 * Starts or stops the server to match the wish. It writes `control.json` in the data folder while it runs.
 * It gives back the text of an error when the server could not start, and null otherwise. A failed start also saves the choice as off,
 * so the menu and the next start match what runs.
 */
export const applyControl = (getWindow: () => BrowserWindow | null): Promise<string | null> => inTurn(() => applyNow(getWindow))

async function applyNow(getWindow: () => BrowserWindow | null): Promise<string | null> {
  const want = await controlWanted()
  if (want && !server) {
    try {
      server = await startControlServer({ infoFile: join(app.getPath('userData'), CONTROL_FILE), relay: makeRelay(getWindow, waiting) })
    } catch (e) {
      await writeAppState({ control: false })
      return `The server could not start, so the choice is off again. ${e instanceof Error ? e.message : String(e)}`
    }
  } else if (!want && server) {
    const s = server
    server = null
    await s.close()
  }
  return null
}

/** The menu item: saves the choice and applies it. */
export const setControl = (on: boolean, getWindow: () => BrowserWindow | null): Promise<string | null> =>
  inTurn(async () => {
    await writeAppState({ control: on })
    return applyNow(getWindow)
  })

export const stopControl = (): Promise<void> =>
  inTurn(async () => {
    const s = server
    server = null
    await s?.close()
  })
