import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(__dirname, '../../out/main/index.js')
import { forgeEnv, startFakeForge, type FakeForge } from '../fakes/fake-forge'

// The fake GitLab, GitHub and Jira of the current test. It is closed after each test.
let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})
const P = encodeURIComponent('team/backend/x')
const EP = (iid: number): string => `projects/${P}/merge_requests/${iid}`

interface Setup {
  root: string
  ud: string
  fixture: string
  bodies: string
  calls: string
  shas: { base: string; head: string }
}

function setup(): Setup {
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2e5-'))
  const root = join(base, 'ws')
  const dir = join(root, 'backend', 'x')
  mkdirSync(dir, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('remote', 'add', 'origin', 'git@gitlab.com:team/backend/x.git')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/a.txt'), 'one\ntwo\nthree\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const b = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-B', 'mr1', b)
  writeFileSync(join(dir, 'src/a.txt'), 'one\nTWO\nthree\n')
  git('commit', '-qam', 'mr1')
  const ud = join(base, 'ud')
  mkdirSync(ud)
  writeFileSync(join(ud, 'app-state.json'), JSON.stringify({ schemaVersion: 1, workspaceRoot: root, firstRunDone: true }))
  return {
    root,
    ud,
    fixture: join(base, 'fixture.json'),
    bodies: join(base, 'bodies.log'),
    calls: join(base, 'calls.log'),
    shas: { base: b, head: git('rev-parse', 'HEAD') }
  }
}

/** MR 12 by `ann`, with the viewer `me`. Extra fixture entries override these. */
function fixtures(s: Setup, over: Record<string, unknown> = {}, state = 'opened'): Record<string, unknown> {
  const mr = {
    web_url: 'https://gitlab.com/team/backend/x/-/merge_requests/12',
    state,
    title: 'Change 12',
    author: { username: 'ann', name: 'Ann Lee' },
    source_branch: 'mr1',
    target_branch: 'main',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    user_notes_count: 0,
    diff_refs: { base_sha: s.shas.base, start_sha: s.shas.base, head_sha: s.shas.head }
  }
  return {
    'GET user': { json: { username: 'me' } },
    [`GET ${EP(12)}`]: { json: mr },
    [`GET ${EP(12)}/approvals`]: { json: { approved_by: [], user_can_approve: true, user_has_approved: false } },
    [`GET ${EP(12)}/discussions`]: { json: [] },
    [`GET ${EP(12)}/reviewers`]: { json: [] },
    ...over
  }
}

async function open(
  s: Setup,
  fixture: Record<string, unknown>,
  env: Record<string, string> = {},
  comments?: object
): Promise<{ app: ElectronApplication; page: Page }> {
  forge = await startFakeForge(fixture as Record<string, any>)
  const dir = join(s.root, '.code-diff', 'reviews', 'R-1')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'review.json'), JSON.stringify({ title: 'Review', mrs: [{ projectPath: 'team/backend/x', iid: 12 }], issues: [] }))
  if (comments) writeFileSync(join(dir, 'comments.json'), JSON.stringify(comments))
  const app = await electron.launch({
    args: [main],
    // The status columns of the home screen read each change too, which would use up the answers that these tests give in a fixed order.
    env: { ...process.env, CODEDIFF_USER_DATA: s.ud, CODEDIFF_NO_REVIEW_STATUS: '1', ...forgeEnv(forge.url), ...env } as Record<string, string>
  })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
  await page.getByTestId('review-R-1').dblclick()
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
  return { app, page }
}

async function toDiff(page: Page): Promise<void> {
  await page.getByTestId('tab-diff').click()
  await page.getByTestId('file-src/a.txt').click()
  await expect(page.locator('table.diff tr.add')).toBeVisible()
}

/** The Back and Forward buttons of the mouse are the buttons 3 and 4. */
const mouseButton = (page: Page, button: 3 | 4): Promise<void> =>
  page.evaluate((b) => void window.dispatchEvent(new MouseEvent('mouseup', { button: b, bubbles: true, cancelable: true })), button)

test('the Back and Forward buttons of the mouse walk through the places, as in a browser', async () => {
  const s = setup()
  const { app, page } = await open(s, fixtures(s))
  // Home, the review, the Diff tab, then the Issues tab
  await toDiff(page)
  const file = page.getByTestId('file-src/a.txt')
  await expect(file).toHaveCount(1)
  await page.getByTestId('tab-issues').click()
  await expect(page.getByTestId('diff-tab')).toHaveCount(0)

  // Back shows the Diff tab with its file, and then the first tab of the review
  await mouseButton(page, 3)
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await expect(file).toHaveCount(1)
  await mouseButton(page, 3)
  await expect(page.getByTestId('diff-tab')).toHaveCount(0)
  await expect(page.getByTestId('mrs-tab')).toBeVisible()

  // Back again leaves the review for Home. With nowhere to go the button does nothing.
  await mouseButton(page, 3)
  await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
  await mouseButton(page, 3)
  await expect(page.getByTestId('home-tab-reviews')).toBeVisible()

  // Forward returns to the review and then to the Diff tab
  await mouseButton(page, 4)
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
  await mouseButton(page, 4)
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await expect(file).toHaveCount(1)

  // A new place drops the places ahead
  await mouseButton(page, 3)
  await page.getByTestId('tab-ac').click()
  await mouseButton(page, 4)
  await expect(page.getByTestId('diff-tab')).toHaveCount(0)
  await app.close()
})
