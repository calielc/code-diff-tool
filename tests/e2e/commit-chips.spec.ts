import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge, type FakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

test('the header of a file shows the last 10 commits as chips, and the older ones in a list', async () => {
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
  for (let i = 1; i <= 12; i++) {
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
  const app = await electron.launch({ args: [main], env: { ...process.env, CODEDIFF_USER_DATA: ud, ...forgeEnv(forge.url) } as Record<string, string> })
  const page = await app.firstWindow()
  await page.getByTestId('review-R-1').dblclick()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-a.txt')).toBeVisible()

  // the 10 newest commits are chips, the 2 oldest are in the list
  await expect(page.getByTestId('more-commits')).toBeVisible()
  await expect(page.getByTestId('more-commits').locator('option').first()).toHaveText('+2 more')
  await expect(page.getByTestId('more-commits').locator('option')).toHaveCount(3)
  for (const sha of shas.slice(2)) await expect(page.getByTestId('commit-' + sha)).toBeVisible()
  for (const sha of shas.slice(0, 2)) await expect(page.getByTestId('commit-' + sha)).toHaveCount(0)
  await app.close()
})
