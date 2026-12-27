import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CH } from '@shared/channels'
import type { UpdateState } from '@shared/update'
import { UpdateService, type Installer } from '../services/updates'
import { handle } from './guard'

const REPO = 'calielc/code-diff-tool'

/** True for an app that the Windows installer put in place. The zip has no uninstaller, so it cannot replace itself. */
function isInstalled(): boolean {
  return process.platform === 'win32' && app.isPackaged && existsSync(join(dirname(app.getPath('exe')), `Uninstall ${app.getName()}.exe`))
}

/** The first use of `autoUpdater` makes it, and it reads the files of a packaged app. So only an installed app calls this. */
function windowsInstaller(): Installer {
  autoUpdater.logger = null
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  // Without a listener, an error event ends the app. The promises of the calls report the same errors.
  autoUpdater.on('error', () => undefined)
  return {
    async download(folder) {
      // GitHub does not answer a request for several ranges at once.
      autoUpdater.setFeedURL({ provider: 'generic', url: folder, useMultipleRangeRequest: false })
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) throw new Error('The release has no update for this app.')
      await autoUpdater.downloadUpdate()
    },
    install: () => autoUpdater.quitAndInstall(true, true)
  }
}

/** Starts the update check and answers the page. `beforeInstall` stops the work that must end before the app closes. */
export function registerUpdateHandlers(beforeInstall: () => Promise<unknown>): void {
  let service: UpdateService | null = null
  handle(CH.updateGet, null, (): UpdateState | null => service?.state ?? null)
  handle(CH.updateInstall, null, async () => {
    if (service?.state?.status !== 'ready') return
    await beforeInstall()
    service.install()
  })

  // A test points the check at its own server. A run from the source code does not check, because its version is not a release.
  const test = process.env['CODEDIFF_TEST'] === '1'
  const testUrl = test ? process.env['CODEDIFF_UPDATE_URL'] : undefined
  if (test ? !testUrl : !app.isPackaged) return
  let installer: Installer | null = null
  try {
    if (isInstalled()) installer = windowsInstaller()
  } catch {
    // The app still tells about a newer version, with a link to its page.
  }
  service = new UpdateService({
    // An app that is not packaged reports "0.0" on Linux, so a test gives the version.
    current: (test && process.env['CODEDIFF_UPDATE_CURRENT']) || app.getVersion(),
    url: testUrl ?? `https://api.github.com/repos/${REPO}/releases`,
    filePrefix: testUrl ? '' : `https://github.com/${REPO}/releases/download/`,
    wanted: process.platform === 'darwin' ? (n) => n.endsWith('.dmg') : (n) => n === 'latest.yml',
    installer,
    delayMs: testUrl ? 0 : undefined,
    onChange: (state) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(CH.updateChanged, state)
    }
  })
  service.start()
}
