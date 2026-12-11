import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')

test('Settings > Show Settings Folder opens the data folder of the app', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-menu-'))
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: base, firstRunDone: true }))
  const forge = await startFakeForge({ 'GET user': { json: { username: 'me' } } })
  const app = await electron.launch({ args: [main], env: { ...process.env, CODEDIFF_USER_DATA: ud, ...forgeEnv(forge.url) } as Record<string, string> })
  await app.firstWindow()

  // The real file manager must not open in a test, so the call is replaced and its argument is kept.
  const opened = await app.evaluate(({ Menu, shell }) => {
    const calls: string[] = []
    shell.openPath = (p: string): Promise<string> => {
      calls.push(p)
      return Promise.resolve('')
    }
    const settings = Menu.getApplicationMenu()?.items.find((i) => i.label === 'Settings')
    const item = settings?.submenu?.items.find((i) => i.label === 'Show Settings Folder')
    item?.click()
    return { found: item !== undefined, calls }
  })
  expect(opened.found).toBe(true)
  expect(opened.calls).toEqual([ud])
  await app.close()
  await forge.close()
})
