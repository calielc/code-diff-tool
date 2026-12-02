import { BrowserWindow } from 'electron'
import { CH } from '@shared/channels'
import { stat } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import type { LaunchArgs, LaunchRequest } from '@shared/launch'
import { handle } from './guard'
import { registerPick } from './issues'

const SPEC_EXT = new Set(['.md', '.txt', '.html', '.htm'])
let pending: LaunchRequest | null = null

/** Keep a request from outside the app and tell the windows. The window takes it when it is ready. */
export async function receiveLaunch(args: LaunchArgs | null): Promise<void> {
  if (!args) return
  // A spec file must be an absolute path to a file of a kind that a review reads. The window gets a token, never the path.
  const paths: string[] = []
  for (const p of args.specs) {
    if (!isAbsolute(p) || !SPEC_EXT.has(extname(p).toLowerCase())) continue
    if (
      await stat(p).then(
        (s) => s.isFile(),
        () => false
      )
    )
      paths.push(p)
  }
  const specs = paths.length > 0 ? { pick: registerPick(paths), names: paths.map((p) => basename(p)) } : null
  pending = { id: args.id, title: args.title, mrs: args.mrs, issues: args.issues, specs, review: '' }
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(CH.launchNew)
}

export function registerLaunchHandlers(): void {
  handle(CH.launchTake, null, (): LaunchRequest | null => {
    const r = pending
    pending = null
    return r
  })
}
