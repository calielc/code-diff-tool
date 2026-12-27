import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')

test('a newer release with installers shows a notice, and a ready update offers a restart', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-update-'))
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: base, firstRunDone: true }))
  const release = (version: string, files: string[]): object => ({
    tag_name: `v${version}`,
    html_url: `https://example.com/v${version}`,
    draft: false,
    prerelease: false,
    assets: files.map((name) => ({ name, state: 'uploaded', browser_download_url: `https://example.com/${name}` }))
  })
  // The version of an app that is not packaged is the one of Electron or of package.json, so the release is far above both.
  const releases = createServer((_req, res) => res.end(JSON.stringify([release('900.0.1', []), release('900.0.0', ['latest.yml', 'App.dmg'])])))
  await new Promise<void>((done) => releases.listen(0, '127.0.0.1', done))
  const forge = await startFakeForge({ 'GET user': { json: { username: 'me' } } })
  const app = await electron.launch({
    args: [main],
    env: {
      ...process.env,
      CODEDIFF_USER_DATA: ud,
      ...forgeEnv(forge.url),
      CODEDIFF_UPDATE_URL: `http://127.0.0.1:${(releases.address() as AddressInfo).port}/`
    } as Record<string, string>
  })
  try {
    const page = await app.firstWindow()
    const notice = page.getByTestId('update-notice')
    await expect(notice).toContainText('Version 900.0.0 is available.')

    // The Prerequisites dialog is over the notice, as every dialog is.
    const dialog = page.getByRole('dialog', { name: 'Prerequisites' })
    await dialog.getByRole('button', { name: 'Continue anyway' }).click()
    await expect(dialog).toHaveCount(0)

    // The browser must not open in a test, so the call is replaced and its argument is kept.
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (url: string): Promise<void> => void ((globalThis as Record<string, unknown>)['opened'] = url)
    })
    await page.getByTestId('update-page').click()
    await expect.poll(() => app.evaluate(() => (globalThis as Record<string, unknown>)['opened'])).toBe('https://example.com/v900.0.0')

    await page.getByTestId('update-later').click()
    await expect(notice).toHaveCount(0)

    // A run from the source code cannot install, so the message of a ready update comes from the test.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('update:changed', { version: '900.0.0', page: 'https://example.com/', status: 'ready' })
    )
    await expect(notice).toContainText('Version 900.0.0 is ready.')
    await expect(page.getByTestId('update-restart')).toBeEnabled()
  } finally {
    await app.close()
    await forge.close()
    releases.close()
  }
})
