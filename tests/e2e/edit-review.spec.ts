import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')

function repo(root: string, name: string): { base: string; head: string } {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('remote', 'add', 'origin', `git@gitlab.com:team/${name}.git`)
  writeFileSync(join(dir, 'f.txt'), '1\n')
  git('add', '-A')
  git('commit', '-qm', 'one')
  const base = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'f.txt'), '2\n')
  git('commit', '-qam', 'two')
  return { base, head: git('rev-parse', 'HEAD') }
}

const mrFixture = (project: string, iid: number, sha: { base: string; head: string }): Record<string, unknown> => {
  const k = `projects/${encodeURIComponent(project)}/merge_requests/${iid}`
  return {
    [`GET ${k}`]: {
      json: {
        web_url: `https://gitlab.com/${project}/-/merge_requests/${iid}`,
        state: 'opened',
        title: `Title ${iid}`,
        author: { username: 'ann' },
        source_branch: 'feat',
        target_branch: 'main',
        diff_refs: { base_sha: sha.base, start_sha: sha.base, head_sha: sha.head }
      }
    },
    [`GET ${k}/approvals`]: { json: { approved_by: [], user_can_approve: true, user_has_approved: false } },
    [`GET ${k}/discussions`]: { json: [] },
    [`GET ${k}/reviewers`]: { json: [] }
  }
}

test('Edit review removes a remote change', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-edit-'))
  const root = join(base, 'ws')
  const x = repo(root, 'x')
  const y = repo(root, 'y')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))
  const folder = join(root, '.code-diff', 'reviews', 'R-1')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'review.json'),
    JSON.stringify({
      title: 'Review',
      mrs: [
        { projectPath: 'team/x', iid: 12 },
        { projectPath: 'team/y', iid: 7 }
      ],
      issues: []
    })
  )
  const forge = await startFakeForge({ 'GET user': { json: { username: 'me' } }, ...mrFixture('team/x', 12, x), ...mrFixture('team/y', 7, y) } as Record<
    string,
    any
  >)
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, CODEDIFF_USER_DATA: ud, CODEDIFF_NO_REVIEW_STATUS: '1', ...forgeEnv(forge.url) } as Record<string, string>
  })
  const page = await app.firstWindow()
  await page.getByTestId('review-R-1').dblclick()
  await expect(page.getByTestId('mr-x!12')).toBeVisible()
  await expect(page.getByTestId('mr-y!7')).toBeVisible()

  await page.getByTestId('edit-review').click()
  await expect(page.getByTestId('name')).toHaveValue('Review')
  await expect(page.getByTestId('urls')).toHaveValue('https://gitlab.com/team/x/-/merge_requests/12\nhttps://gitlab.com/team/y/-/merge_requests/7')
  await page.getByTestId('urls').fill('https://gitlab.com/team/x/-/merge_requests/12')
  await page.getByTestId('check').click()
  await expect(page.getByTestId('check-removed')).toContainText('y!7')
  await page.getByTestId('create').click()

  await expect(page.getByTestId('mr-x!12')).toBeVisible()
  await expect(page.getByTestId('mr-y!7')).toHaveCount(0)
  await expect(page.getByTestId('subtitle')).toContainText('1 remote change in 1 repository')
  await app.close()
  await forge.close()
})
