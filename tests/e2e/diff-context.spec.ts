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
/** A file of 30 lines. The change replaces line 10 and line 20. */
const LINES = Array.from({ length: 30 }, (_, i) => `l${i + 1}`)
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
  writeFileSync(join(dir, 'src/a.txt'), LINES.join('\n') + '\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const b = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-B', 'mr1', b)
  writeFileSync(join(dir, 'src/a.txt'), LINES.map((l, i) => (i === 9 || i === 19 ? l.toUpperCase() : l)).join('\n') + '\n')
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
  await expect(page.locator('table.diff tr.add').first()).toBeVisible()
}

const codeRows = (page: Page): Promise<number> => page.locator('table.diff td.code').count()

test('the chevron next to Diff view chooses how many unchanged lines show around a change, and Final has no chevron', async () => {
  const s = setup()
  const { app, page } = await open(s, fixtures(s))
  await toDiff(page)

  // The default is 3: two blocks of 3 lines, the removed line, the added line and 3 lines
  await expect(page.getByTestId('context-value')).toHaveText('3')
  await expect.poll(() => codeRows(page)).toBe(16)

  // The menu has the six choices, and 3 is marked
  await page.getByTestId('context-toggle').click()
  await expect(page.getByRole('listbox', { name: 'Lines of context' }).getByRole('option')).toHaveText(['1', '3', '5', '7', '9', 'All'])
  await expect(page.getByTestId('context-3')).toHaveAttribute('aria-selected', 'true')

  // 1 line: two blocks of 4 rows
  await page.getByTestId('context-1').click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(page.getByTestId('context-value')).toHaveText('1')
  await expect.poll(() => codeRows(page)).toBe(8)

  // 5 lines: the two changes are 9 lines apart, so the blocks join into lines 5 to 25 and the two removed lines
  await page.getByTestId('context-toggle').click()
  await page.getByTestId('context-5').click()
  await expect.poll(() => codeRows(page)).toBe(23)
  await expect(page.locator('table.diff td.code', { hasText: /^l5$/ })).toHaveCount(1)
  await expect(page.locator('table.diff td.code', { hasText: /^l4$/ })).toHaveCount(0)

  // All shows the whole file: 30 lines and the two removed ones, in Split too
  await page.getByTestId('context-toggle').click()
  await page.getByTestId('context-all').click()
  await expect(page.getByTestId('context-value')).toHaveText('All')
  await expect.poll(() => codeRows(page)).toBe(32)
  await page.getByTestId('layout-side').click()
  await expect(page.locator('table.diff.side')).toBeVisible()
  await expect(page.locator('table.diff.side tr:has(td.code)')).toHaveCount(30)
  await page.getByTestId('layout-inline').click()

  // The choice is kept, and Escape closes the menu without a change
  await page.getByTestId('context-toggle').click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(page.getByTestId('context-value')).toHaveText('All')

  // Final is the new file as it will look. It has no chevron, because it has no context to choose.
  await expect(page.getByTestId('layout-full')).toHaveText('Final')
  await page.getByTestId('layout-full').click()
  await expect(page.getByTestId('context-toggle')).toHaveCount(0)
  await expect(page.locator('table.diff.full td.code')).toHaveCount(30)
  await app.close()
})
