import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgeEnv, startFakeForge } from '../fakes/fake-forge'

const main = join(__dirname, '../../out/main/index.js')
const EP = `projects/${encodeURIComponent('team/backend/x')}/merge_requests/12`

test('a viewed mark goes away when new commits change the file', async () => {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e-viewed-'))
  const root = join(base, 'ws')
  const dir = join(root, 'backend', 'x')
  mkdirSync(dir, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('remote', 'add', 'origin', 'git@gitlab.com:team/backend/x.git')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  writeFileSync(join(dir, 'b.txt'), 'one\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const b = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'a.txt'), 'two\n')
  writeFileSync(join(dir, 'b.txt'), 'two\n')
  git('commit', '-qam', 'change')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))
  const review = join(root, '.code-diff', 'reviews', 'R-1')
  mkdirSync(review, { recursive: true })
  writeFileSync(join(review, 'review.json'), JSON.stringify({ title: 'Review', mrs: [{ projectPath: 'team/backend/x', iid: 12 }], issues: [] }))

  const run = async (head: string): Promise<{ viewedA: boolean; viewedB: boolean; note: string; chips: Record<string, boolean> }> => {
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
      [`GET ${EP}/discussions`]: { json: [] },
      [`GET ${EP}/reviewers`]: { json: [] }
    } as Record<string, any>)
    const app = await electron.launch({
      args: [main],
      env: { ...process.env, CODEDIFF_USER_DATA: ud, CODEDIFF_NO_REVIEW_STATUS: '1', ...forgeEnv(forge.url) } as Record<string, string>
    })
    const page = await app.firstWindow()
    await page.getByTestId('review-R-1').dblclick()
    await page.getByTestId('tab-diff').click()
    await expect(page.getByTestId('file-a.txt')).toBeVisible()
    if (head === first) {
      await page.getByTestId('file-a.txt').locator('input[type=checkbox]').check()
      await page.getByTestId('file-b.txt').locator('input[type=checkbox]').check()
      await expect(page.getByTestId('file-a.txt')).toHaveClass(/viewed/)
    }
    await page.waitForTimeout(500)
    const out = {
      viewedA: ((await page.getByTestId('file-a.txt').getAttribute('class')) ?? '').includes('viewed'),
      viewedB: ((await page.getByTestId('file-b.txt').getAttribute('class')) ?? '').includes('viewed'),
      note: (await page.getByTestId('review-bar-text').textContent()) ?? '',
      chips: Object.fromEntries(
        await Promise.all(
          (await page.locator('label[data-testid^="commit-"]').all()).map(
            async (c) => [(await c.getAttribute('data-testid')) ?? '', await c.locator('input').isChecked()] as const
          )
        )
      )
    }
    await app.close()
    await forge.close()
    return out
  }

  const first = git('rev-parse', 'HEAD')
  expect(await run(first)).toMatchObject({ viewedA: true, viewedB: true })

  // A new commit changes a.txt only, and the review is opened again.
  writeFileSync(join(dir, 'a.txt'), 'three\n')
  git('commit', '-qam', 'more')
  const second = git('rev-parse', 'HEAD')
  const after = await run(second)
  expect(after.viewedA).toBe(false)
  expect(after.viewedB).toBe(true)
  expect(after.note).toContain('1 file changed after you viewed it')
  // The commit that was seen stays viewed, and the new one is still to do.
  expect(after.chips).toEqual({ [`commit-${first.slice(0, 7)}`]: true, [`commit-${second.slice(0, 7)}`]: false })
})
