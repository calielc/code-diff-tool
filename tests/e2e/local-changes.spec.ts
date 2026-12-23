import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

test('reviews the worktrees and branches of a local repo: no forge, the diff comes from git', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-local-'))
  const root = join(base, 'ws')
  const dir = join(base, 'my app')
  const wt = join(base, 'my app wt')
  // The Home screen needs a workspace with one clone that has an origin. The local changes live outside it.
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
  for (const [branch, text] of [
    ['feat/greeting', 'hello local'],
    ['feat/wt', 'from the worktree'],
    ['feat/third', 'third branch']
  ]) {
    git(dir, 'checkout', '-q', '-b', branch, 'main')
    writeFileSync(join(dir, 'a.ts'), `export const a = 1\nexport const text = "${text}"\n`)
    git(dir, 'commit', '-qam', `Add ${text}`)
  }
  git(dir, 'checkout', '-q', 'main')
  git(dir, 'worktree', 'add', '-q', wt, 'feat/wt')
  writeFileSync(join(wt, 'notes.txt'), 'not committed yet\n')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))

  // Forge access must be ready too. The fake forge supplies it and is never called for a local change.
  const forge = await startFakeForge({ 'GET user': { json: { username: 'me' } } })
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, CODEDIFF_USER_DATA: ud, ...forgeEnv(forge.url), CODEDIFF_TEST_PICK_FOLDER: dir, CODEDIFF_WATCH_MS: '500' } as Record<string, string>
  })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
  await page.getByTestId('new-review').click()

  // Pick the repo: its worktree and its branches are listed, and the default branch is left out.
  await page.getByTestId('add-local-folder').click()
  const items = page.getByTestId('local-item')
  await expect(items).toHaveCount(3)
  await expect(page.getByTestId('local-group')).toContainText('my app')
  await page.getByRole('checkbox', { name: 'worktree feat/wt' }).check()
  await page.getByRole('checkbox', { name: 'branch feat/greeting' }).check()
  // The worktree has an uncommitted file, and its line has the box ticked from the start.
  await expect(page.getByRole('checkbox', { name: 'uncommitted' }).first()).toBeChecked()
  await page.getByTestId('check').click()
  const list = page.getByTestId('check-list')
  await expect(list).toContainText('feat/wt')
  await expect(list).toContainText('feat/greeting')
  await expect(list).not.toContainText('feat/third')
  await page.getByTestId('create').click()

  // The local changes are in their own table under the change requests.
  await expect(page.getByTestId('local-table').locator('tbody tr')).toHaveCount(2)
  await expect(page.getByTestId('local-table')).toContainText('feat/wt + uncommitted')
  await expect(page.getByTestId('local-table')).toContainText('main')

  // The grid of local changes fills its window, and the number column stays narrow
  await page.setViewportSize({ width: 2400, height: 900 })
  const grid = page.getByTestId('local-table')
  expect(await grid.evaluate((t) => t.getBoundingClientRect().width / t.parentElement!.clientWidth)).toBeGreaterThan(0.98)
  expect((await grid.locator('thead th').nth(0).boundingBox())!.width).toBeLessThanOrEqual(120)

  // New work in the worktree is noticed, and the banner names the branch, not a change request number.
  writeFileSync(join(wt, 'more.txt'), 'one more file\n')
  await expect(page.getByTestId('refresh-banner')).toContainText('New local changes on feat/wt + uncommitted', { timeout: 15_000 })
  await expect(page.getByTestId('refresh-banner')).not.toContainText('New commits')

  // Edit review opens the same dialog with what the review holds. A new branch is ticked, and the held ones keep their numbers.
  await page.getByTestId('edit-review').click()
  await expect(page.getByRole('heading', { name: 'Edit review' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'worktree feat/wt' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'branch feat/greeting' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'branch feat/third' })).not.toBeChecked()
  await page.getByRole('checkbox', { name: 'branch feat/third' }).check()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-summary')).toHaveText('3 changes will be in the review, 0 skipped.')
  await page.getByTestId('create').click()
  await expect(page.getByTestId('local-table').locator('tbody tr')).toHaveCount(3)
  await expect(page.getByTestId('local-table').locator('tbody tr').nth(2)).toContainText('feat/third')

  // A branch that is unticked leaves the review.
  // One unsent draft sits on the change that will leave, and one on a change that stays.
  const reviewFolder = join(root, '.code-diff', 'reviews', readdirSync(join(root, '.code-diff', 'reviews'))[0])
  const sha = 'a'.repeat(40)
  const draft = (id: string, mr: string): object => ({
    id,
    mr,
    diffRefs: { base: sha, start: sha, head: sha },
    path: 'a.ts',
    oldPath: 'a.ts',
    oldLine: null,
    newLine: 1,
    body: 'x'
  })
  writeFileSync(
    join(reviewFolder, 'comments.json'),
    JSON.stringify({
      c0000000000000000000000000000001: draft('c0000000000000000000000000000001', 'my app wt!1'),
      c0000000000000000000000000000002: draft('c0000000000000000000000000000002', 'my app!2')
    })
  )
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByTestId('local-table')).toBeVisible()
  await page.getByTestId('tab-mrs').click()
  await page.getByTestId('edit-review').click()
  await page.getByRole('checkbox', { name: 'worktree feat/wt' }).uncheck()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-removed')).toContainText('Leaving the review')
  await expect(page.getByTestId('check-removed')).toContainText('1 unsent draft')
  await page.getByTestId('create').click()
  await expect(page.getByTestId('local-table').locator('tbody tr')).toHaveCount(2)
  await expect(page.getByTestId('local-table')).not.toContainText('feat/wt')
  // The numbers of the changes that stay did not move, and the draft of the change that left is gone.
  await expect(page.getByTestId('local-table').locator('tbody tr td:first-child')).toHaveText(['!2', '!3'])
  const left = Object.keys(JSON.parse(readFileSync(join(reviewFolder, 'comments.json'), 'utf8')) as object)
  expect(left).toEqual(['c0000000000000000000000000000002'])
  await expect(page.getByTestId('local-table')).toContainText('feat/third')

  await page.getByTestId('tab-diff').click()
  await page.locator('.trow.group', { hasText: 'Local · feat/third' }).click()
  await expect(page.getByText('third branch').first()).toBeVisible()
  await app.close()
  await forge.close()
})
