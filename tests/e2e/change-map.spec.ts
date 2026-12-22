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
/** A file of 300 lines. The change removes line 50, replaces line 150, and replaces lines 285 and 297 near the end. */
const LINES = Array.from({ length: 300 }, (_, i) => `l${i + 1}`)
const NEXT = LINES.map((l, i) => (i === 149 || i === 284 || i === 296 ? l.toUpperCase() : l)).filter((_, i) => i !== 49)
const TS = Array.from({ length: 40 }, (_, i) => (i === 4 ? '// an old note' : `export const v${i} = ${i}`))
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
  writeFileSync(join(dir, 'src/b.ts'), TS.join('\n') + '\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const b = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-B', 'mr1', b)
  writeFileSync(join(dir, 'src/a.txt'), NEXT.join('\n') + '\n')
  // The comment goes away, and one line of code changes far from it
  writeFileSync(
    join(dir, 'src/b.ts'),
    TS.filter((l) => !l.startsWith('//'))
      .map((l) => l.replace('v30 = 30', 'v30 = 31'))
      .join('\n') + '\n'
  )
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

const thread = (id: string, line: number, resolved: boolean): object => ({
  id: id.repeat(40),
  notes: [
    {
      id: line,
      body: 'note ' + line,
      resolvable: true,
      resolved,
      author: { username: 'bob', name: 'bob' },
      created_at: '2026-01-03T10:00:00Z',
      position: { new_path: 'src/a.txt', old_path: 'src/a.txt', new_line: line }
    }
  ]
})

test('the Final view has a map of the changes beside the scroll bar, and buttons that go from one change to the next', async () => {
  const s = setup()
  const { app, page } = await open(s, fixtures(s, { [`GET ${EP(12)}/discussions`]: { json: [thread('a', 200, false), thread('b', 250, true)] } }))
  await toDiff(page)

  // Inline and Split have the strip too
  await expect(page.getByTestId('change-mark')).toHaveCount(4)
  await page.getByTestId('layout-side').click()
  await expect(page.locator('table.diff.side')).toBeVisible()
  await expect(page.getByTestId('change-mark')).toHaveCount(4)

  // Final: one mark for each change, the removal included
  await page.getByTestId('layout-full').click()
  const marks = page.getByTestId('change-mark')
  await expect(marks).toHaveCount(4)
  await expect(marks.first()).toHaveClass(/del/)

  // Next goes through all four, also the two that share the last screen, and stays on the last one
  const line = (text: string) => page.locator('table.diff.full tr', { has: page.locator('td.code', { hasText: new RegExp(`^${text}$`) }) })
  // The removed line is folded into a bar, which is the first change
  const bar = page.getByTestId('removed-bar').first()
  await expect(bar).toHaveAttribute('aria-expanded', 'false')
  await page.getByTestId('next-change').click()
  await expect(bar).toBeInViewport()
  await bar.click()
  await expect(line('l50')).toHaveClass(/del/)
  await bar.click()
  await expect(line('l50')).toHaveCount(0)

  // A replaced block starts at the bar of its removed line, so that is what flashes
  const bars = page.locator('table.diff.full tr.gone')
  for (const i of [1, 2, 3, 3]) {
    await page.getByTestId('next-change').click()
    await expect(bars.nth(i)).toHaveClass(/flash/)
    await expect(bars.nth(i)).toBeInViewport()
    await expect(bars.nth(i)).not.toHaveClass(/flash/)
  }
  await page.getByTestId('prev-change').click()
  await expect(bars.nth(2)).toHaveClass(/flash/)

  // A click on a mark goes to its change
  await marks.first().click()
  await expect(line('l51')).toBeInViewport()

  // A round mark for each comment: open and resolved look different, and a click goes to the card
  const talk = page.getByTestId('comment-mark')
  await expect(talk).toHaveCount(2)
  await expect(talk.first()).toHaveClass(/open/)
  await expect(talk.last()).toHaveClass(/resolved/)
  await talk.last().click()
  await expect(page.locator('table.diff.full [data-testid="thread"]').last()).toBeInViewport()

  // A removed comment is a change at the level All only, and the map follows the level
  await page.getByTestId('file-src/b.ts').click()
  await expect(marks).toHaveCount(1)
  await page.getByRole('button', { name: /^Filter/ }).click()
  await page.getByRole('group', { name: 'Changes' }).getByRole('button', { name: 'All' }).click()
  await expect(marks).toHaveCount(2)
  await page.keyboard.press('Escape')

  await app.close()
})
