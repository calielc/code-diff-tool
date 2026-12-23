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
const DOC = [
  '---',
  'name: doc',
  '---',
  '# Guide',
  '',
  '| Key | Value |',
  '| --- | ----- |',
  '| a   | 1     |',
  '',
  '```ts',
  'const one = 1',
  '',
  'const two = 2',
  '```',
  '',
  '[good](https://example.com) and [bad](javascript:alert(1))',
  '',
  '<button id="raw">raw</button>',
  '',
  '![logo](https://example.com/logo.png)',
  ''
].join('\n')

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
  const base = mkdtempSync(join(tmpdir(), 'codediff-e2emd-'))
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
  writeFileSync(join(dir, 'README.md'), '# Old\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const b = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-B', 'mr1', b)
  writeFileSync(join(dir, 'src/a.txt'), LINES.map((l, i) => (i === 9 || i === 19 ? l.toUpperCase() : l)).join('\n') + '\n')
  writeFileSync(join(dir, 'README.md'), DOC)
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

const fixturesRefs = (s: Setup): Record<string, string> => ({ base_sha: s.shas.base, start_sha: s.shas.base, head_sha: s.shas.head })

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

test('Preview shows a changed Markdown file rendered, and keeps its comments in sight', async () => {
  const s = setup()
  const position = { ...fixturesRefs(s), position_type: 'text', new_path: 'README.md', old_path: 'README.md', new_line: 4, old_line: null }
  const note = {
    id: 1,
    body: 'A note on the title',
    author: { username: 'ann', name: 'Ann Lee' },
    created_at: '2026-01-02T00:00:00Z',
    resolvable: true,
    resolved: false,
    system: false,
    position
  }
  const { app, page } = await open(s, fixtures(s, { [`GET ${EP(12)}/discussions`]: { json: [{ id: 'd1', notes: [note] }] } }))
  await page.getByTestId('tab-diff').click()

  // A code file has no Preview choice
  await page.getByTestId('file-src/a.txt').click()
  await expect(page.locator('table.diff tr.add').first()).toBeVisible()
  await expect(page.getByTestId('layout-preview')).toHaveCount(0)
  await page.getByTestId('layout-side').click()

  await page.getByTestId('file-README.md').click()
  await page.getByTestId('layout-preview').click()
  const doc = page.getByTestId('md-preview')
  await expect(doc.locator('h1')).toHaveText('Guide')
  await expect(doc.locator('table td')).toHaveText(['a', '1'])
  await expect(doc.locator('pre').nth(1)).toContainText('const two = 2')
  await expect(doc.locator('pre').first()).toContainText('name: doc')
  await expect(doc.locator('a')).toHaveText(['good'])
  await expect(doc.locator('#raw, img')).toHaveCount(0)
  await expect(doc.locator('.mdimg')).toHaveText('Picture: logo')
  await expect(page.getByTestId('context-toggle')).toBeDisabled()
  await expect(page.getByTestId('wrap-toggle')).toBeDisabled()
  await expect(page.locator('table.diff')).toHaveCount(0)
  await expect(page.getByTestId('hidden-threads')).toContainText('A note on the title')
  if (process.env.PREVIEW_SHOT) await page.screenshot({ path: process.env.PREVIEW_SHOT })

  // The other files keep their layout, and Preview is kept for Markdown
  await page.getByTestId('file-src/a.txt').click()
  await expect(page.locator('table.diff.side')).toBeVisible()
  await page.getByTestId('file-README.md').click()
  await expect(doc).toBeVisible()

  // Final brings the lines back
  await page.getByTestId('layout-full').click()
  await expect(page.locator('table.diff.full')).toBeVisible()
  await expect(doc).toHaveCount(0)
  await app.close()
})

test('Preview lists a saved line draft of the Markdown file', async () => {
  const s = setup()
  const draft = {
    id: 'c1',
    mr: 'backend/x!12',
    diffRefs: { base: s.shas.base, start: s.shas.base, head: s.shas.head },
    path: 'README.md',
    oldPath: 'README.md',
    oldLine: null,
    newLine: 4,
    body: 'A draft on the title'
  }
  const { app, page } = await open(s, fixtures(s), {}, { c1: draft })
  await page.getByTestId('tab-diff').click()
  await page.getByTestId('file-README.md').click()
  await page.getByTestId('layout-preview').click()
  await expect(page.getByTestId('line-drafts')).toContainText('A draft on the title')
  await app.close()
})
