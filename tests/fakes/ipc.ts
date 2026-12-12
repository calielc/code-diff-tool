// Helpers for the tests of the IPC handlers. A test mocks `electron` with an `ipcMain.handle` that fills a map (`vi.mock` is hoisted, so the
// mock stays in the test file), registers the
// handlers of one area through the real `handle` guard, and calls them as the renderer would.
import { setAppOrigins } from '../../src/main/ipc/guard'

export type Handlers = Map<string, (event: unknown, raw: unknown) => unknown>

/** The page of the app, and the event that a message from it carries. */
export const APP_PAGE = 'http://localhost:5173/'
export const pageEvent = (extra: object = {}): unknown => ({ senderFrame: { url: APP_PAGE }, sender: { isDestroyed: () => false }, ...extra })

export const allowApp = (): void => setAppOrigins([APP_PAGE])

/** Calls a registered handler as the page of the app. */
export const invoke = (handlers: Handlers, channel: string, arg?: unknown, event: unknown = pageEvent()): Promise<unknown> => {
  const fn = handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return Promise.resolve().then(() => fn(event, arg))
}
