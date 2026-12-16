import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { parseControlInfo } from '../../src/shared/control'
import type { FakeForge } from '../fakes/fake-forge'
import { home, launch, makeEnv, mrFixture, openReview, seedReview, type Env } from './naming-helpers'

let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
  delete process.env['CODEDIFF_CONTROL']
})

/** Calls a tool the way the MCP bridge does: the file in the data folder gives the socket and the token. */
function tool(env: Env, name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; result?: any; error?: string }> {
  const info = parseControlInfo(readFileSync(join(env.ud, 'control.json'), 'utf8'))
  if (!info) throw new Error('no control.json')
  return new Promise((resolve, reject) => {
    const socket = createConnection(info.endpoint)
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', reject)
    socket.on('connect', () => socket.write(JSON.stringify({ id: 1, token: info.token, tool: name, args }) + '\n'))
    socket.on('data', (c: string) => {
      buffer += c
      if (buffer.includes('\n')) {
        socket.destroy()
        resolve(JSON.parse(buffer))
      }
    })
  })
}

async function start(extra: (env: Env) => Record<string, unknown> = () => ({})): Promise<{ page: Awaited<ReturnType<typeof home>>; env: Env }> {
  process.env['CODEDIFF_CONTROL'] = '1'
  const env = makeEnv()
  seedReview(env, 'R-1')
  const started = await launch(env, { ...mrFixture('team/backend/x', 12, env.shas.a, env.shas.b), ...extra(env) })
  forge = started.forge
  return { page: await home(started.app), env }
}

test('the control interface reads the state of the window and marks a commit as viewed in the real app', async () => {
  // Arrange
  const { page, env } = await start()
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result?.screen)).toBe('home')
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  await expect(page.getByTestId('file-f.txt')).not.toHaveClass(/viewed/)

  // Act: read the state, list the commits and mark the commit of the change
  const state = await tool(env, 'get_state')
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)
  const listed = (await tool(env, 'list_commits')).result as { mr: string; commits: { sha: string; files: number; viewed: boolean }[] }[]
  const commit = listed[0].commits.find((c) => c.files > 0)!
  const marked = await tool(env, 'set_commit_viewed', { sha: commit.sha.slice(0, 10) })

  // Assert: the window shows the mark, the state counts it and the central file holds it
  expect(state.result.review).toMatchObject({ slug: 'R-1', tab: 'diff', viewed: { total: 1 } })
  expect(commit.viewed).toBe(false)
  expect(marked).toMatchObject({ ok: true, result: { sha: commit.sha, viewed: true, files: 1 } })
  await expect(page.getByTestId('file-f.txt')).toHaveClass(/viewed/)
  expect((await tool(env, 'get_state')).result.review.viewed.files).toBe(1)
  await expect.poll(() => readFileSync(join(env.ud, 'viewed-commits.csv'), 'utf8')).toContain(`${commit.sha},f.txt`)

  // Act again: take the mark away
  await tool(env, 'set_commit_viewed', { sha: commit.sha, viewed: false })

  // Assert
  await expect(page.getByTestId('file-f.txt')).not.toHaveClass(/viewed/)
})

test('set_file_viewed marks the open file when no path is given', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await page.getByTestId('file-f.txt').click()
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result?.review?.openFile?.path)).toBe('f.txt')
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act
  const r = await tool(env, 'set_file_viewed')

  // Assert
  expect(r).toMatchObject({ ok: true, result: { path: 'f.txt', viewed: true } })
  await expect(page.getByTestId('file-f.txt')).toHaveClass(/viewed/)
})

test('a tool that cannot be done comes back as a plain error and changes nothing', async () => {
  // Arrange
  const { page, env } = await start()

  // Act: no review is open yet, then a commit that is not in the review
  const none = await tool(env, 'list_commits')
  await openReview(page, 'R-1')
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)
  const missing = await tool(env, 'set_commit_viewed', { sha: 'deadbeefdeadbeef' })
  const bad = await tool(env, 'set_commit_viewed', { sha: 5 })

  // Assert
  expect(none).toMatchObject({ ok: false, error: expect.stringContaining('No review is open') })
  expect(missing).toMatchObject({ ok: false, error: expect.stringContaining('No commit') })
  expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('must be a string') })
})

test('the interface is off until it is turned on', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')

  // Act
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  await home(started.app)

  // Assert
  expect(() => readFileSync(join(env.ud, 'control.json'))).toThrow()
})

const draftsOnDisk = (env: Env): Record<string, { body: string; newLine: number | null; oldLine: number | null; path: string | null }> => {
  const file = join(env.root, '.code-diff', 'reviews', 'R-1', 'comments.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

test('a review through prompts: read the diff, read the code, leave a draft, show the file, delete the draft, and nothing is posted', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act and assert: the files, the diff and the code
  const files = await tool(env, 'list_files', { unviewed_only: true })
  expect(files.result).toEqual([expect.objectContaining({ path: 'f.txt', status: 'M', added: 1, removed: 1, viewed: false, openThreads: 0, drafts: 0 })])
  const diff = await tool(env, 'get_diff', { path: 'f.txt', level: 'all' })
  expect(diff.result.text).toContain('NEW   OLD  | line')
  expect(diff.result.text).toMatch(/\|\s*-1\b/)
  expect(diff.result.text).toMatch(/\|\s*\+2\b/)
  const code = await tool(env, 'get_file', { path: 'f.txt' })
  expect(code.result).toMatchObject({ text: '1 | 2', total: 1 })

  // Act and assert: a draft on the added line is saved in the review and not posted
  const added = await tool(env, 'add_draft_comment', { path: 'f.txt', line: 1, body: 'Why change this to 2?' })
  expect(added).toMatchObject({ ok: true, result: { path: 'f.txt', line: 1, posted: false } })
  const id = added.result.id as string
  await expect.poll(() => Object.keys(draftsOnDisk(env))).toEqual([id])
  expect(draftsOnDisk(env)[id]).toMatchObject({ body: 'Why change this to 2?', newLine: 1, oldLine: null, path: 'f.txt' })
  const threads = await tool(env, 'list_threads', {})
  expect(threads.result).toEqual([expect.objectContaining({ kind: 'draft', id, path: 'f.txt', line: 1 })])
  expect((await tool(env, 'list_files')).result[0]).toMatchObject({ drafts: 1 })

  // Act and assert: a line that the diff does not show is refused, and nothing is saved
  const bad = await tool(env, 'add_draft_comment', { path: 'f.txt', line: 50, body: 'nope' })
  expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('does not show') })
  expect(Object.keys(draftsOnDisk(env))).toEqual([id])

  // Act and assert: the window moves to the file
  await page
    .getByTestId('tab-mrs')
    .click()
    .catch(() => undefined)
  const opened = await tool(env, 'open_file', { path: 'f.txt', line: 1 })
  expect(opened).toMatchObject({ ok: true, result: { opened: 'f.txt', line: 1 } })
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result.review.tab)).toBe('diff')
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result.review.openFile?.path)).toBe('f.txt')

  // Act and assert: the draft goes away, and a draft that does not exist is refused
  expect(await tool(env, 'delete_draft', { id })).toMatchObject({ ok: true, result: { deleted: true } })
  await expect.poll(() => Object.keys(draftsOnDisk(env))).toEqual([])
  expect(await tool(env, 'delete_draft', { id })).toMatchObject({ ok: false, error: expect.stringContaining('No draft') })

  // Assert: the forge got no write at all
  expect(forge?.bodies).toEqual([])
})

test('a draft comment on the whole change needs no path', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act
  const r = await tool(env, 'add_draft_comment', { body: 'Overall: please split this change.' })

  // Assert
  expect(r).toMatchObject({ ok: true, result: { path: null, posted: false } })
  await expect.poll(() => Object.values(draftsOnDisk(env)).map((d) => d.path)).toEqual([null])
})

const day = (offset: number): string => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

test('commits show their date and subject, and every commit before a day is marked as viewed in one call', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act and assert: the list has the date and the subject of the commit that the change holds
  const listed = (await tool(env, 'list_commits')).result as { commits: { sha: string; date: string; subject: string; author: string; files: number }[] }[]
  const commit = listed[0].commits.find((c) => c.files > 0)!
  expect(commit).toMatchObject({ subject: 'two', author: 'T' })
  expect(Date.parse(commit.date)).not.toBeNaN()

  // Act and assert: a day before the commit takes nothing, and the file stays unviewed
  const none = await tool(env, 'set_commits_viewed', { before: day(-1) })
  expect(none).toMatchObject({ ok: true, result: { commits: 0, files: 0 } })
  await expect(page.getByTestId('file-f.txt')).not.toHaveClass(/viewed/)

  // Act and assert: a day after the commit takes it
  const all = await tool(env, 'set_commits_viewed', { before: day(1) })
  expect(all).toMatchObject({ ok: true, result: { commits: 1, files: 1, viewed: true } })
  await expect(page.getByTestId('file-f.txt')).toHaveClass(/viewed/)
  await expect.poll(() => readFileSync(join(env.ud, 'viewed-commits.csv'), 'utf8')).toContain(`${commit.sha},f.txt`)

  // Act and assert: a range that excludes the commit takes the mark of nothing, and viewed false takes it away
  expect(await tool(env, 'set_commits_viewed', { after: day(1), viewed: false })).toMatchObject({ ok: true, result: { commits: 0 } })
  await expect(page.getByTestId('file-f.txt')).toHaveClass(/viewed/)
  expect(await tool(env, 'set_commits_viewed', { after: day(-1), viewed: false })).toMatchObject({ ok: true, result: { commits: 1 } })
  await expect(page.getByTestId('file-f.txt')).not.toHaveClass(/viewed/)
})

test('set_commits_viewed refuses a missing bound and a bad date, and changes nothing', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act
  const none = await tool(env, 'set_commits_viewed', {})
  const bad = await tool(env, 'set_commits_viewed', { before: 'last tuesday' })

  // Assert
  expect(none).toMatchObject({ ok: false, error: expect.stringContaining('before, after') })
  expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('not a date') })
  expect(existsSync(join(env.ud, 'viewed-commits.csv'))).toBe(false)
})

const MR = (n: number): string => `https://gitlab.com/team/backend/x/-/merge_requests/${n}`
const cloneOf = (env: Env): string => join(env.root, 'backend', 'x')
const git = (env: Env, ...a: string[]): string => execFileSync('git', a, { cwd: cloneOf(env), encoding: 'utf8' }).trim()
type ReviewFile = {
  id: string
  title?: string
  mrs: { provider?: string; iid: number; projectPath: string; branch?: string; base?: string; uncommitted?: boolean }[]
  skipped: unknown[]
}
const reviewJson = (env: Env, slug: string): ReviewFile => JSON.parse(readFileSync(join(env.root, '.code-diff', 'reviews', slug, 'review.json'), 'utf8'))

/** The fake forge answers for a second change request of the same clone. */
const secondMr = (env: Env): Record<string, unknown> => {
  const { 'GET user': _user, ...rest } = mrFixture('team/backend/x', 13, env.shas.a, env.shas.b) as Record<string, unknown>
  return rest
}

test('on the Home screen, with no review open, the reviews can be listed and one can be opened by a part of its name', async () => {
  // Arrange
  const { env } = await start()

  // Act
  const state = await tool(env, 'get_state')
  const listed = await tool(env, 'list_reviews')
  const missing = await tool(env, 'open_review', { review: 'nothing like it' })
  const opened = await tool(env, 'open_review', { review: 'old name' })

  // Assert
  expect(state.result).toMatchObject({ screen: 'home', review: null })
  expect(listed.result).toEqual([expect.objectContaining({ slug: 'R-1', id: 'Old name', open: false })])
  expect(missing).toMatchObject({ ok: false, error: expect.stringContaining('The reviews are: Old name') })
  expect(opened).toMatchObject({ ok: true, result: { opened: 'R-1' } })
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result.review?.slug)).toBe('R-1')
  expect((await tool(env, 'list_reviews')).result[0]).toMatchObject({ open: true })
})

test('add_to_review adds a merge request to a review from the Home screen, and does not add it twice', async () => {
  // Arrange
  const { env } = await start(secondMr)
  expect(reviewJson(env, 'R-1').mrs).toHaveLength(1)

  // Act
  const added = await tool(env, 'add_to_review', { review: 'R-1', change_urls: [MR(13)] })
  const again = await tool(env, 'add_to_review', { review: 'R-1', change_urls: [MR(13)] })

  // Assert: the review file holds both changes, and the window stayed on Home
  expect(added).toMatchObject({ ok: true, result: { review: 'R-1', addedChanges: 1, rebuilt: false, opened: false } })
  expect(reviewJson(env, 'R-1').mrs.map((m) => m.iid)).toEqual([12, 13])
  expect(again).toMatchObject({ ok: false, error: expect.stringContaining('in the review already') })
  expect((await tool(env, 'get_state')).result.screen).toBe('home')
})

test('add_to_review with open:true shows the review, and an open review is rebuilt with the new change', async () => {
  // Arrange
  const { page, env } = await start(secondMr)
  await tool(env, 'open_review', { review: 'R-1' })
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)
  expect((await tool(env, 'get_state')).result.review.changes).toHaveLength(1)

  // Act: no review is named, so the open one is used
  const added = await tool(env, 'add_to_review', { change_urls: [MR(13)] })

  // Assert
  expect(added).toMatchObject({ ok: true, result: { review: 'R-1', addedChanges: 1, rebuilt: true } })
  await expect.poll(async () => (await tool(env, 'get_state')).result.review?.changes?.length).toBe(2)
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
})

test('add_to_review without a review needs one when none is open', async () => {
  // Arrange
  const { env } = await start(secondMr)

  // Act
  const r = await tool(env, 'add_to_review', { change_urls: [MR(13)] })

  // Assert
  expect(r).toMatchObject({ ok: false, error: expect.stringContaining('No review is open') })
  expect(reviewJson(env, 'R-1').mrs).toHaveLength(1)
})

test('add_to_review pins a named local branch, and a folder alone follows the branch that is checked out when the review is built', async () => {
  // Arrange: a branch with its own commit, and the clone left on it
  const { env } = await start()
  const main = git(env, 'rev-parse', '--abbrev-ref', 'HEAD')
  git(env, 'checkout', '-q', '-b', 'feat-local')
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'local work'], { cwd: cloneOf(env) })

  // Act: a named branch with its base, then the folder alone with its uncommitted work
  const named = await tool(env, 'add_to_review', { review: 'R-1', local_changes: [{ folder: cloneOf(env), branch: 'feat-local', base: main }] })
  const current = await tool(env, 'add_to_review', { review: 'R-1', local_changes: [{ folder: cloneOf(env), uncommitted: true }] })

  // Assert: the file keeps the branch that was named, and no branch for the folder alone
  expect(named).toMatchObject({ ok: true, result: { addedChanges: 1 } })
  expect(current).toMatchObject({ ok: true, result: { addedChanges: 1 } })
  const local = reviewJson(env, 'R-1').mrs.filter((m) => m.provider === 'local')
  expect(local).toHaveLength(2)
  expect(local[0]).toMatchObject({ projectPath: cloneOf(env), branch: 'feat-local', base: main })
  expect(local[0].uncommitted).toBeUndefined()
  expect(local[1]).toMatchObject({ projectPath: cloneOf(env), uncommitted: true })
  expect(local[1].branch).toBeUndefined()

  // Assert: opened, the review shows both local changes by the branch that is checked out
  await tool(env, 'open_review', { review: 'R-1' })
  await expect.poll(async () => (await tool(env, 'get_state')).result.review?.changes?.length).toBe(3)
  const changes = (await tool(env, 'get_state')).result.review.changes as { title: string }[]
  expect(changes.filter((c) => c.title === 'feat-local')).toHaveLength(2)
})

test('add_to_review refuses what is not a change, a folder that is not a full path, and a review that does not exist', async () => {
  // Arrange
  const { env } = await start()

  // Act
  const badUrl = await tool(env, 'add_to_review', { review: 'R-1', change_urls: ['https://example.com/nope'] })
  const badFolder = await tool(env, 'add_to_review', { review: 'R-1', local_changes: [{ folder: 'relative/path' }] })
  const noReview = await tool(env, 'add_to_review', { review: 'ghost', change_urls: [MR(13)] })
  const nothing = await tool(env, 'add_to_review', { review: 'R-1' })

  // Assert
  expect(badUrl).toMatchObject({ ok: false, error: expect.stringContaining('not the address') })
  expect(badFolder).toMatchObject({ ok: false, error: expect.stringContaining('full path') })
  expect(noReview).toMatchObject({ ok: false, error: expect.stringContaining('No review named ghost') })
  expect(nothing).toMatchObject({ ok: false, error: expect.stringContaining('Nothing to add') })
  expect(reviewJson(env, 'R-1').mrs).toHaveLength(1)
})

test('create_review starts a new review from the Home screen, and refuses a taken ID or no change', async () => {
  // Arrange
  const { env } = await start()

  // Act
  const created = await tool(env, 'create_review', { id: 'NEW-1', title: 'A new one', change_urls: [MR(12)] })
  const taken = await tool(env, 'create_review', { id: ' new-1 ', change_urls: [MR(12)] })
  const empty = await tool(env, 'create_review', { id: 'NEW-2' })
  const unnamed = await tool(env, 'create_review', { change_urls: [MR(12)] })

  // Assert
  expect(created).toMatchObject({ ok: true, result: { slug: 'NEW-1', id: 'NEW-1', changes: 1, skipped: [], opened: false } })
  expect(reviewJson(env, 'NEW-1')).toMatchObject({ id: 'NEW-1', title: 'A new one', mrs: [{ iid: 12 }] })
  expect(taken).toMatchObject({ ok: false, error: expect.stringContaining('already exists') })
  expect(empty).toMatchObject({ ok: false, error: expect.stringContaining('at least one change') })
  // With no ID, the first change names the review, as in the form.
  expect(unnamed).toMatchObject({ ok: true, result: { id: 'x-12' } })
  expect((await tool(env, 'list_reviews')).result.map((r: { id: string }) => r.id).sort()).toEqual(['NEW-1', 'Old name', 'x-12'])
  expect((await tool(env, 'get_state')).result.screen).toBe('home')
})

test('create_review with open:true opens the new review in the window', async () => {
  // Arrange
  const { env } = await start()

  // Act
  const created = await tool(env, 'create_review', { id: 'SHOW-1', change_urls: [MR(12)], open: true })

  // Assert
  expect(created).toMatchObject({ ok: true, result: { slug: 'SHOW-1', opened: true } })
  await expect.poll(() => tool(env, 'get_state').then((r) => r.result.review?.slug)).toBe('SHOW-1')
})

test('create_review lists a change with no local clone as skipped, and fails when nothing can be reviewed', async () => {
  // Arrange
  const { env } = await start()
  const other = 'https://gitlab.com/team/other/y/-/merge_requests/5'

  // Act
  const none = await tool(env, 'create_review', { id: 'NOCLONE', change_urls: [other] })

  // Assert
  expect(none.ok).toBe(false)
  expect(existsSync(join(env.root, '.code-diff', 'reviews', 'NOCLONE'))).toBe(false)
})

const savedScopes = (env: Env): Record<string, Record<string, any>> => JSON.parse(readFileSync(join(env.ud, 'ui-prefs.json'), 'utf8')).scopes

test('set_change_filters changes the pills of Owned by me and shows that tab, and the pills keep their other groups', async () => {
  // Arrange
  const { page, env } = await start()
  await expect(page.getByTestId('home-tab-reviews')).toHaveAttribute('aria-selected', 'true')

  // Act
  const r = await tool(env, 'set_change_filters', { list: 'owned', states: ['open', 'merged'], approvals: ['not_approved'] })
  const bad = await tool(env, 'set_change_filters', { list: 'mine', states: ['open'] })
  const empty = await tool(env, 'set_change_filters', { list: 'owned' })

  // Assert: the tab changed, and the file keeps the new pills
  expect(r).toMatchObject({ ok: true, result: { list: 'owned', shown: true } })
  await expect(page.getByTestId('home-tab-assigned')).toHaveAttribute('aria-selected', 'true')
  await expect
    .poll(() => savedScopes(env)['home']?.['list:assigned']?.filters)
    .toMatchObject({
      states: { draft: false, opened: true, merged: true, closed: false },
      approvals: { approvedByMe: false, approvedByOthers: false, notApproved: true }
    })
  expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('owned or reviewer') })
  expect(empty).toMatchObject({ ok: false, error: expect.stringContaining('Nothing to change') })

  // Act: the other list, with the window left where it is
  const second = await tool(env, 'set_change_filters', { list: 'reviewer', states: [], show: false })
  expect(second).toMatchObject({ ok: true, result: { shown: false } })
  await expect(page.getByTestId('home-tab-assigned')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => savedScopes(env)['home']?.['list:reviewer']?.filters?.states).toEqual({ draft: false, opened: false, merged: false, closed: false })
  // The first list kept its pills.
  expect(savedScopes(env)['home']?.['list:assigned']?.filters?.states?.merged).toBe(true)
})

test('set_file_filters changes the search box and the buttons of the file tree, and clear removes them', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()

  // Act: a text that no file has hides the file
  const set = await tool(env, 'set_file_filters', { text: 'zzz-nothing', statuses: ['deleted'] })

  // Assert
  expect(set).toMatchObject({ ok: true })
  await expect(page.getByLabel('Filter files')).toHaveValue('zzz-nothing')
  await expect(page.getByTestId('file-f.txt')).toHaveCount(0)
  expect(savedScopes(env)['review:R-1']?.['diff.statuses']).toEqual(['D'])

  // Act: clear
  await tool(env, 'set_file_filters', { clear: true })

  // Assert
  await expect(page.getByLabel('Filter files')).toHaveValue('')
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  expect(await tool(env, 'set_file_filters', { statuses: ['added'] })).toMatchObject({ ok: false })
  expect(await tool(env, 'set_file_filters', {})).toMatchObject({ ok: false, error: expect.stringContaining('Nothing to change') })
})

test('set_files_viewed marks many files at once by status, by path and by text, and refuses a call that names no file', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act and assert: nothing named
  expect(await tool(env, 'set_files_viewed', {})).toMatchObject({ ok: false, error: expect.stringContaining('all:true') })
  expect(await tool(env, 'set_files_viewed', { paths: ['nope.txt'] })).toMatchObject({ ok: false, error: expect.stringContaining('nope.txt') })
  expect((await tool(env, 'list_files')).result[0].viewed).toBe(false)

  // Act: a status that no file has changes nothing, then the status that f.txt has
  const none = await tool(env, 'set_files_viewed', { status: ['deleted'] })
  const some = await tool(env, 'set_files_viewed', { status: ['modified'], path_contains: 'F.TXT' })

  // Assert
  expect(none).toMatchObject({ ok: true, result: { files: 0 } })
  expect(some).toMatchObject({ ok: true, result: { files: 1, paths: ['f.txt'] } })
  await expect.poll(async () => (await tool(env, 'list_files')).result[0].viewed).toBe(true)

  // Act: take the marks away
  await tool(env, 'set_files_viewed', { all: true, viewed: false })
  await expect.poll(async () => (await tool(env, 'list_files')).result[0].viewed).toBe(false)
})

test('add_draft_comments saves many drafts, or none when one is wrong, and delete_drafts removes them', async () => {
  // Arrange
  const { page, env } = await start()
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('file-f.txt')).toBeVisible()
  await expect.poll(() => tool(env, 'list_commits').then((r) => r.ok)).toBe(true)

  // Act: one comment is wrong, so none is saved
  const bad = await tool(env, 'add_draft_comments', {
    comments: [
      { body: 'ok', path: 'f.txt', line: 1 },
      { body: 'wrong line', path: 'f.txt', line: 999 }
    ]
  })

  // Assert
  expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('comments[1]') })
  expect(Object.keys(draftsOnDisk(env))).toHaveLength(0)

  // Act: two good ones
  const good = await tool(env, 'add_draft_comments', { comments: [{ body: 'one', path: 'f.txt', line: 1 }, { body: 'two' }] })

  // Assert
  expect(good).toMatchObject({ ok: true, result: { saved: 2, posted: false } })
  await expect.poll(() => Object.keys(draftsOnDisk(env)).length).toBe(2)

  // Act: delete one by a wrong id, then all
  expect(await tool(env, 'delete_drafts', { ids: ['nope'] })).toMatchObject({ ok: false, error: expect.stringContaining('Nothing was deleted') })
  expect(Object.keys(draftsOnDisk(env))).toHaveLength(2)
  expect(await tool(env, 'delete_drafts', {})).toMatchObject({ ok: false })
  expect(await tool(env, 'delete_drafts', { all: true })).toMatchObject({ ok: true, result: { deleted: 2 } })
  await expect.poll(() => Object.keys(draftsOnDisk(env)).length).toBe(0)
})
