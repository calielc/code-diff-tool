import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
const P = encodeURIComponent('team/backend/x')
const EP = `projects/${P}/merge_requests/12`

test('a folder or a change request in the tree shows all its files in one scroll', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-span-'))
  const root = join(base, 'ws')
  const dir = join(root, 'backend', 'x')
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'docs'))
  const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('remote', 'add', 'origin', 'git@gitlab.com:team/backend/x.git')
  for (const f of ['src/a.txt', 'src/b.txt', 'docs/c.txt']) writeFileSync(join(dir, f), 'one\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const b = git('rev-parse', 'HEAD')
  for (const f of ['src/a.txt', 'src/b.txt', 'docs/c.txt']) writeFileSync(join(dir, f), 'two\n')
  git('commit', '-qam', 'change')
  const head = git('rev-parse', 'HEAD')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))
  const review = join(root, '.code-diff', 'reviews', 'R-1')
  mkdirSync(review, { recursive: true })
  writeFileSync(join(review, 'review.json'), JSON.stringify({ title: 'Review', mrs: [{ projectPath: 'team/backend/x', iid: 12 }], issues: [] }))

  const general = {
    id: 'g'.repeat(40),
    notes: [{ id: 7, body: 'A general remark', resolvable: true, resolved: false, author: { username: 'bob' }, created_at: '2026-01-03T10:00:00Z' }]
  }
  const forge = await startFakeForge({
    'GET user': { json: { username: 'me' } },
    [`GET ${EP}`]: {
      json: {
        web_url: 'https://gitlab.com/team/backend/x/-/merge_requests/12',
        state: 'opened',
        title: 'Change 12',
        author: { username: 'ann' },
        source_branch: 'mr1',
        target_branch: 'main',
        diff_refs: { base_sha: b, start_sha: b, head_sha: head }
      }
    },
    [`GET ${EP}/approvals`]: { json: { approved_by: [], user_can_approve: true, user_has_approved: false } },
    [`GET ${EP}/discussions`]: { json: [general] },
    [`GET ${EP}/reviewers`]: { json: [] }
  } as Record<string, any>)
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, CODEDIFF_USER_DATA: ud, CODEDIFF_NO_REVIEW_STATUS: '1', ...forgeEnv(forge.url) } as Record<string, string>
  })
  const page = await app.firstWindow()
  await page.getByTestId('review-R-1').dblclick()
  await page.getByTestId('tab-diff').click()
  await page.getByTestId('file-docs/c.txt').click()
  const sections = page.locator('[data-entry]')
  await expect(sections).toHaveCount(0)

  // A folder shows the files below it, one after the other.
  await page.locator('.trow.folder', { hasText: 'src' }).click()
  await expect(sections).toHaveCount(2)
  await expect(page.getByTestId('conversation')).toHaveCount(0)

  // The change request shows its threads first and then every file.
  await page.locator('.trow.group').click()
  await expect(sections).toHaveCount(3)
  await expect(page.getByTestId('conversation')).toContainText('A general remark')

  // The change request keeps the selection, and the file at the top only has a soft mark.
  await expect(page.locator('.trow.group')).toHaveClass(/focused/)
  await expect(page.getByTestId('file-docs/c.txt')).toHaveClass(/soft/)

  // v marks the file at the top as viewed.
  await page.keyboard.press('v')
  await expect(page.getByTestId('file-docs/c.txt')).toHaveClass(/viewed/)
  await expect(page.getByTestId('file-src/a.txt')).not.toHaveClass(/viewed/)

  // The arrow keys pick like a click: the next row is the docs folder, which has one file.
  await page.keyboard.press('ArrowDown')
  await expect(sections).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(sections).toHaveCount(0)
  await expect(page.getByTestId('file-docs/c.txt')).toHaveClass(/current/)

  // Space marks the focused file as viewed, and takes the mark away when it is on already.
  await page.keyboard.press(' ')
  await expect(page.getByTestId('file-docs/c.txt')).not.toHaveClass(/viewed/)
  await page.keyboard.press(' ')
  await expect(page.getByTestId('file-docs/c.txt')).toHaveClass(/viewed/)

  // On a folder, Space marks every file below it, and a second Space takes all the marks away.
  await page.locator('.trow.folder', { hasText: 'src' }).click()
  await page.keyboard.press(' ')
  await expect(page.getByTestId('file-src/a.txt')).toHaveClass(/viewed/)
  await expect(page.getByTestId('file-src/b.txt')).toHaveClass(/viewed/)
  await page.keyboard.press(' ')
  await expect(page.getByTestId('file-src/a.txt')).not.toHaveClass(/viewed/)
  await expect(page.getByTestId('file-src/b.txt')).not.toHaveClass(/viewed/)

  // A file shows alone again.
  await page.getByTestId('file-docs/c.txt').click()
  await expect(sections).toHaveCount(0)
  await app.close()
  await forge.close()
})
