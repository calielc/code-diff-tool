import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

test('the uncommitted work of a local change has its own chip, and its Viewed mark ends only when that file changes', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-uncommitted-'))
  const root = join(base, 'ws')
  const dir = join(base, 'app')
  mkdirSync(join(root, 'x'), { recursive: true })
  git(join(root, 'x'), 'init', '-q')
  git(join(root, 'x'), 'config', 'user.name', 'T')
  git(join(root, 'x'), 'config', 'user.email', 't@example.com')
  git(join(root, 'x'), 'remote', 'add', 'origin', 'git@gitlab.com:team/x.git')
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Ada')
  git(dir, 'config', 'user.email', 'ada@example.com')
  writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'base')
  git(dir, 'checkout', '-q', '-b', 'feat/x')
  writeFileSync(join(dir, 'a.ts'), 'export const a = 2\n')
  git(dir, 'commit', '-qam', 'change a')
  const committed = git(dir, 'rev-parse', '--short=7', 'HEAD')
  // Two files with uncommitted work.
  writeFileSync(join(dir, 'one.txt'), 'one v1\n')
  writeFileSync(join(dir, 'two.txt'), 'two v1\n')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))

  const forge = await startFakeForge({ 'GET user': { json: { username: 'me' } } })
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, CODEDIFF_USER_DATA: ud, ...forgeEnv(forge.url), CODEDIFF_TEST_PICK_FOLDER: dir } as Record<string, string>
  })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
  await page.getByTestId('new-review').click()
  await page.getByTestId('add-local-folder').click()
  await expect(page.getByRole('checkbox', { name: 'uncommitted' }).first()).toBeChecked()
  await page.getByTestId('check').click()
  await page.getByTestId('create').click()
  await expect(page.getByTestId('local-table')).toContainText('feat/x + uncommitted')
  await page.getByTestId('tab-diff').click()

  const chip = (): ReturnType<typeof page.getByTestId> => page.getByTestId('commit-uncommitted').locator('input')
  const head = page.getByTestId('viewed-now')

  // A file that is only uncommitted shows the pill "uncommitted", then HEAD. A file with a commit shows the commit and the pill is not there.
  await page.getByTestId('file-one.txt').click()
  await expect(page.getByTestId('commit-uncommitted')).toContainText('uncommitted')
  await expect(page.getByTestId(`commit-${committed}`)).toHaveCount(0)
  await page.getByTestId('file-a.ts').click()
  await expect(page.getByTestId(`commit-${committed}`)).toBeVisible()
  await expect(page.getByTestId('commit-uncommitted')).toHaveCount(0)

  // Mark both uncommitted files as viewed with the pill.
  for (const f of ['one.txt', 'two.txt']) {
    await page.getByTestId(`file-${f}`).click()
    await chip().check()
    await expect(head).toBeChecked()
    await expect(page.getByTestId(`file-${f}`)).toHaveClass(/viewed/)
  }

  // New work in one file ends the mark of that file only. The other file stays viewed.
  writeFileSync(join(dir, 'one.txt'), 'one v2\n')
  await page.getByRole('button', { name: 'Reload' }).click()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-one.txt')).not.toHaveClass(/viewed/, { timeout: 15_000 })
  await expect(page.getByTestId('file-two.txt')).toHaveClass(/viewed/)

  // The same work again gives the same hash, and the mark of the file comes back with it. Discarding the work leaves the committed commit alone.
  writeFileSync(join(dir, 'one.txt'), 'one v1\n')
  await page.getByRole('button', { name: 'Reload' }).click()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-one.txt')).toHaveClass(/viewed/, { timeout: 15_000 })

  await app.close()
  await forge.close()
})
