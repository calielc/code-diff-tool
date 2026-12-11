import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge, type FakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

/** A review of one change with `count` commits that all change a.txt. The Diff tab is open on it. */
async function open(count: number): Promise<{ app: ElectronApplication; page: Page; shas: string[]; ud: string; root: string; env: Record<string, string> }> {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-chips-'))
  const root = join(base, 'ws')
  const dir = join(root, 'backend', 'svc')
  mkdirSync(dir, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('config', 'core.autocrlf', 'false')
  git('remote', 'add', 'origin', 'git@gitlab.com:team/backend/svc.git')
  writeFileSync(join(dir, 'a.txt'), 'v0\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const baseSha = git('rev-parse', 'HEAD')
  const shas: string[] = []
  for (let i = 1; i <= count; i++) {
    writeFileSync(join(dir, 'a.txt'), `v${i}\n`)
    git('commit', '-qam', `change ${i}`)
    shas.push(git('rev-parse', 'HEAD').slice(0, 7))
  }
  const head = git('rev-parse', 'HEAD')

  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))
  const P = encodeURIComponent('team/backend/svc')
  forge = await startFakeForge({
    'GET user': { json: { username: 'me' } },
    [`GET projects/${P}/merge_requests/5`]: {
      json: {
        web_url: 'https://gitlab.com/team/backend/svc/-/merge_requests/5',
        state: 'opened',
        title: 'Many commits',
        description: '',
        author: { username: 'ann' },
        source_branch: 'b',
        target_branch: 'main',
        diff_refs: { base_sha: baseSha, start_sha: baseSha, head_sha: head }
      }
    },
    [`GET projects/${P}/merge_requests/5/approvals`]: { json: { approved_by: [], user_can_approve: true, user_has_approved: false } },
    [`GET projects/${P}/merge_requests/5/discussions`]: { json: [] },
    [`GET projects/${P}/merge_requests/5/reviewers`]: { json: [] }
  })
  const rdir = join(root, '.code-diff', 'reviews', 'R-1')
  mkdirSync(rdir, { recursive: true })
  writeFileSync(
    join(rdir, 'review.json'),
    JSON.stringify({
      title: 'Many commits',
      mrs: [{ provider: 'gitlab', host: 'gitlab.com', projectPath: 'team/backend/svc', iid: 5 }],
      skipped: [],
      issues: []
    })
  )
  const env = { ...process.env, CODEDIFF_USER_DATA: ud, ...forgeEnv(forge.url) } as Record<string, string>
  const app = await electron.launch({ args: [main], env })
  const page = await app.firstWindow()
  await page.getByTestId('review-R-1').dblclick()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-a.txt')).toBeVisible()
  return { app, page, shas, ud, root, env }
}

test('the header of a file shows the last 10 commits as chips, and the older ones in a list', async () => {
  const { app, page, shas } = await open(12)
  // the 10 newest commits are chips, the 2 oldest are in the list
  await expect(page.getByTestId('more-commits')).toBeVisible()
  await expect(page.getByTestId('more-commits').locator('option').first()).toHaveText('+2 more')
  await expect(page.getByTestId('more-commits').locator('option')).toHaveCount(3)
  for (const sha of shas.slice(2)) await expect(page.getByTestId('commit-' + sha)).toBeVisible()
  for (const sha of shas.slice(0, 2)) await expect(page.getByTestId('commit-' + sha)).toHaveCount(0)
  await app.close()
})

test('the Viewed mark of a file is kept for each commit: HEAD marks every commit, and all the commits mark HEAD', async () => {
  const { app, page, shas } = await open(3)
  const head = page.getByTestId('viewed-now')
  const chip = (sha: string): ReturnType<Page['getByTestId']> => page.getByTestId('commit-' + sha).locator('input')

  // HEAD marks every commit of the file.
  await head.check()
  for (const sha of shas) await expect(chip(sha)).toBeChecked()
  await expect(page.getByTestId('file-a.txt')).toHaveClass(/viewed/)

  // Taking the HEAD mark away takes it from every commit.
  await head.uncheck()
  for (const sha of shas) await expect(chip(sha)).not.toBeChecked()

  // Marking the commits one by one marks HEAD with the last one, and not before.
  await chip(shas[0]).check()
  await chip(shas[1]).check()
  await expect(head).not.toBeChecked()
  await expect(page.getByTestId('file-a.txt')).not.toHaveClass(/viewed/)
  await chip(shas[2]).check()
  await expect(head).toBeChecked()
  await expect(page.getByTestId('file-a.txt')).toHaveClass(/viewed/)

  // One commit that loses its mark takes the HEAD mark away, and the other commits stay viewed.
  await chip(shas[1]).uncheck()
  await expect(head).not.toBeChecked()
  await expect(page.getByTestId('file-a.txt')).not.toHaveClass(/viewed/)
  await expect(chip(shas[0])).toBeChecked()
  await expect(chip(shas[2])).toBeChecked()
  await app.close()
})

test('the viewed commits are kept in one central file, so a file viewed in one review shows as viewed in another', async () => {
  const { app, shas, ud, root, env } = await open(3)
  const { page } = { page: await app.firstWindow() }
  await page.getByTestId('viewed-now').check()
  await expect(page.getByTestId('file-a.txt')).toHaveClass(/viewed/)
  await page.waitForTimeout(500)
  await app.close()

  // The central file has a header and one row for each file in a commit: the commit, a comma and the path. It names no review.
  const rows = readFileSync(join(ud, 'viewed-commits.csv'), 'utf8').trim().split('\n')
  expect(rows[0]).toBe('sha,path')
  const full = execFileSync('git', ['log', '--format=%H', '-3'], { cwd: join(root, 'backend', 'svc'), encoding: 'utf8' })
    .trim()
    .split('\n')
  expect(rows.slice(1).sort()).toEqual(full.map((sha) => `${sha},a.txt`).sort())

  // A second review that holds the same change shows the file as viewed, with every commit viewed.
  const second = join(root, '.code-diff', 'reviews', 'R-2')
  mkdirSync(second, { recursive: true })
  copyFileSync(join(root, '.code-diff', 'reviews', 'R-1', 'review.json'), join(second, 'review.json'))
  const again = await electron.launch({ args: [main], env })
  const next = await again.firstWindow()
  await next.getByTestId('review-R-2').dblclick()
  await next.getByTestId('tab-diff').click()
  await expect(next.getByTestId('file-a.txt')).toHaveClass(/viewed/)
  await expect(next.getByTestId('viewed-now')).toBeChecked()
  for (const sha of shas) await expect(next.getByTestId('commit-' + sha).locator('input')).toBeChecked()
  await again.close()
})
