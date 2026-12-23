import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { home, launch, makeEnv, mrFixture, seedReview, SHORT, type Env } from './naming-helpers'
import type { FakeForge, Fixture } from '../fakes/fake-forge'

let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

test('the list of reviews has a Name column and no Slug column, and the filter works on the name', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  seedReview(env, 'R-2', { title: 'Second review' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  const headers = (await page.locator('table.reviews thead th').allTextContents()).map((t) => t.replace(/[▲▼]/g, '').trim())

  // Assert
  expect(headers).toEqual(['Name', 'Issues', 'Last opened', 'Changes', 'Approved', 'Comments', 'Pipelines', ''])
  const first = page.getByTestId('review-R-1')
  await expect(first.locator('td').first()).toHaveText('Old name', { timeout: SHORT })
  await expect(first).not.toContainText('R-1')

  await page.getByLabel('Filter reviews').fill('second')
  await expect(page.getByTestId('review-R-2')).toBeVisible({ timeout: SHORT })
  await expect(page.getByTestId('review-R-1')).toHaveCount(0)
  await started.app.close()
})

test('the filter box sits in the tab bar next to Start review, and the page has no heading and no count under it', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  seedReview(env, 'R-2', { title: 'Second review' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  const input = await page.getByLabel('Filter reviews').boundingBox()
  const table = await page.locator('table.reviews').boundingBox()

  // Assert: the box is in the tab bar, above the grid, and the Start review button is at its right
  expect(input).not.toBeNull()
  expect(input!.y + input!.height).toBeLessThanOrEqual(table!.y)
  await expect(page.locator('.tabbar').getByLabel('Filter reviews')).toBeVisible()
  const button = await page.getByTestId('new-review').boundingBox()
  expect(input!.x + input!.width).toBeLessThanOrEqual(button!.x)
  await expect(page.getByRole('heading', { name: 'Reviews' })).toHaveCount(0)

  // The count of the reviews shows once, in the footer of the grid, and not under the heading
  await expect(page.getByTestId('showing')).toHaveText('Showing 2 of 2 reviews')
  await expect(page.getByText(/^\d+ reviews?$/)).toHaveCount(0)
  await started.app.close()
})

test('the name of a review has no tooltip', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1', { title: 'A review with a long name' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act and assert
  await expect(page.getByTestId('review-R-1').locator('td').first()).toHaveText('A review with a long name', { timeout: SHORT })
  await expect(page.getByTestId('review-R-1').locator('td').first()).not.toHaveAttribute('title', /.+/)
  await started.app.close()
})

test('the Open and Delete buttons of every review are visible and clickable without a hover', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  seedReview(env, 'R-2', { title: 'Second review' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  const second = page.getByTestId('review-R-2')

  // Assert: no hover and no selection of that row
  await expect(second.getByRole('button', { name: 'Open' })).toBeVisible({ timeout: SHORT })
  await expect(second.getByRole('button', { name: 'Delete review R-2' })).toHaveCount(0)
  await second.click()
  await expect(page.getByTestId('review-preview').getByRole('button', { name: 'Delete review R-2' })).toBeVisible()
  await page.getByTestId('review-preview').getByRole('button', { name: 'Delete review R-2' }).click()
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: SHORT })
  await started.app.close()
})

/** One open thread, as GitLab answers the discussions of a change. */
const openThread = [
  {
    id: 'a'.repeat(40),
    notes: [
      { id: 1, body: 'Why?', resolvable: true, resolved: false, author: { username: 'bob', name: 'Bob' }, created_at: '2026-01-03T10:00:00Z', position: null }
    ]
  }
]

/** A change with the given approvals, discussions and pipeline status. Its pipeline has no jobs. */
function change(
  env: Env,
  iid: number,
  over: { approvedBy?: string[]; discussions?: unknown[]; pipeline?: string; state?: string; draft?: boolean }
): Record<string, unknown> {
  const base = mrFixture('team/backend/x', iid, env.shas.a, env.shas.b)
  const k = `projects/${encodeURIComponent('team/backend/x')}/merge_requests/${iid}`
  const info = (base[`GET ${k}`] as { json: Record<string, unknown> }).json
  return {
    ...base,
    [`GET ${k}`]: {
      json: {
        ...info,
        state: over.state ?? 'opened',
        draft: over.draft === true,
        work_in_progress: over.draft === true,
        head_pipeline: over.pipeline ? { id: iid, project_id: 1, status: over.pipeline, web_url: 'https://gitlab.com/p' } : null
      }
    },
    [`GET ${k}/approvals`]: {
      json: { approved_by: (over.approvedBy ?? []).map((username) => ({ user: { username } })), user_can_approve: true, user_has_approved: false }
    },
    [`GET ${k}/discussions`]: { json: over.discussions ?? [] },
    [`GET projects/1/pipelines/${iid}/jobs`]: { json: [] },
    [`GET projects/1/pipelines/${iid}/bridges`]: { json: [] }
  }
}

const mr = (iid: number): Record<string, unknown> => ({ provider: 'gitlab', host: 'gitlab.com', projectPath: 'team/backend/x', iid })

test('a review row shows how many changes are approved, the open comments and the pipelines, summed over its changes', async () => {
  // Arrange: R-1 has a failing change with an open comment, R-2 has one green change, R-3 has a change that cannot be read
  const env = makeEnv()
  seedReview(env, 'R-1', { title: 'Failing one', mrs: [mr(12), mr(13)] })
  seedReview(env, 'R-2', { title: 'Green one', mrs: [mr(14)] })
  seedReview(env, 'R-3', { title: 'Unreadable one', mrs: [mr(99)] })
  const fixture = {
    ...change(env, 12, { approvedBy: ['ann'], discussions: openThread, pipeline: 'failed' }),
    ...change(env, 13, { pipeline: 'success' }),
    ...change(env, 14, { approvedBy: ['ann', 'cy'], pipeline: 'success' })
  }
  const started = await launch(env, fixture)
  forge = started.forge
  const page = await home(started.app)
  const cell = (slug: string, which: 'approved' | 'comments' | 'pipeline'): Locator => page.getByTestId(`review-${slug}`).getByTestId(`status-${which}`)

  // Assert: R-1 has 1 of 2 approved, 1 open comment and 1 failing pipeline
  await expect(cell('R-1', 'approved')).toHaveText('1 of 2', { timeout: 10_000 })
  await expect(cell('R-1', 'comments')).toHaveText('1 open')
  await expect(cell('R-1', 'pipeline')).toHaveText('1 failing')

  // Assert: R-2 is approved, has no open comment and all its pipelines are green
  await expect(cell('R-2', 'approved')).toHaveText('1 of 1')
  await expect(cell('R-2', 'comments')).toHaveText('none open')
  await expect(cell('R-2', 'pipeline')).toHaveText('all green')

  // Assert: a review whose changes cannot be read shows dashes
  await expect(page.getByTestId('review-R-3').locator('td').nth(4)).toHaveText('–')
  await started.app.close()
})

test.describe('the status columns refresh by themselves', () => {
  const k = `projects/${encodeURIComponent('team/backend/x')}/merge_requests/12`
  const reads = (f: FakeForge): number => f.calls.filter((c) => c.endpoint === k).length

  async function start(): Promise<{ page: Page; env: Env; app: ElectronApplication }> {
    const env = makeEnv()
    seedReview(env, 'R-1', { title: 'Watched one', mrs: [mr(12)] })
    const started = await launch(env, change(env, 12, { pipeline: 'running' }))
    forge = started.forge
    const page = await home(started.app)
    // A fake clock moves the poll without a wait. The page loads again so that its timers use the fake clock.
    await page.clock.install()
    await page.reload()
    await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
    return { page, env, app: started.app }
  }
  const approved = (page: Page): Locator => page.getByTestId('review-R-1').getByTestId('status-approved')

  test('a poll after 2 minutes reads the changes again and shows the new numbers', async () => {
    // Arrange
    const { page, env, app } = await start()
    await expect(approved(page)).toHaveText('0 of 1', { timeout: 10_000 })
    const before = reads(forge!)
    forge!.setFixture(change(env, 12, { approvedBy: ['ann'], pipeline: 'success' }) as Fixture)

    // Act
    await page.clock.fastForward(120_000)

    // Assert: the status changes without any click, and the change was read again
    await expect(approved(page)).toHaveText('1 of 1', { timeout: 10_000 })
    await expect(page.getByTestId('review-R-1').getByTestId('status-pipeline')).toHaveText('all green')
    expect(reads(forge!)).toBeGreaterThan(before)
    await app.close()
  })

  test('no poll runs before 2 minutes have passed', async () => {
    // Arrange
    const { page, app } = await start()
    await expect(approved(page)).toHaveText('0 of 1', { timeout: 10_000 })
    const before = reads(forge!)

    // Act
    await page.clock.fastForward(100_000)
    await page.waitForTimeout(500)

    // Assert
    expect(reads(forge!)).toBe(before)
    await app.close()
  })

  test('a focus of the window within 30 seconds uses the read that the main process kept', async () => {
    // Arrange
    const { page, app } = await start()
    await expect(approved(page)).toHaveText('0 of 1', { timeout: 10_000 })
    const before = reads(forge!)

    // Act
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(800)

    // Assert
    expect(reads(forge!)).toBe(before)
    await app.close()
  })

  test('no poll runs while another tab shows', async () => {
    // Arrange
    const { page, app } = await start()
    await expect(approved(page)).toHaveText('0 of 1', { timeout: 10_000 })
    await page.getByTestId('home-tab-assigned').click()
    await page.waitForTimeout(800)
    const before = reads(forge!)

    // Act
    await page.clock.fastForward(300_000)
    await page.waitForTimeout(800)

    // Assert
    expect(reads(forge!)).toBe(before)
    await app.close()
  })
})

test('the Changes column counts the open, draft, merged and closed changes, and says all merged when nothing is left to do', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-A', { title: 'Still going', mrs: [mr(12), mr(13), mr(14), mr(15)] })
  seedReview(env, 'R-B', { title: 'All done', mrs: [mr(16), mr(17)] })
  seedReview(env, 'R-C', { title: 'Done with one closed', mrs: [mr(18), mr(19)] })
  const fixture = {
    ...change(env, 12, {}),
    ...change(env, 13, { draft: true }),
    ...change(env, 14, { state: 'merged' }),
    ...change(env, 15, { state: 'closed' }),
    ...change(env, 16, { state: 'merged' }),
    ...change(env, 17, { state: 'merged' }),
    ...change(env, 18, { state: 'merged' }),
    ...change(env, 19, { state: 'closed' })
  }
  const started = await launch(env, fixture)
  forge = started.forge
  const page = await home(started.app)
  const cell = (slug: string): Locator => page.getByTestId(`review-${slug}`).getByTestId('status-states')
  const pills = (slug: string): Promise<string[]> => cell(slug).locator('.statepill').allTextContents()

  // Assert: a review that is still going shows a pill for each state that has changes, in the order open, draft, merged, closed
  await expect(cell('R-A').locator('.statepill')).toHaveCount(4, { timeout: 10_000 })
  expect(await pills('R-A')).toEqual(['1 open', '1 draft', '1 merged', '1 closed'])
  await expect(cell('R-A')).not.toContainText('all merged')
  await expect(cell('R-A').locator('.statepill.opened')).toHaveCount(1)
  await expect(cell('R-A').locator('.statepill.draft')).toHaveCount(1)

  // Assert: when every change is merged, one green word says so and no pill repeats it
  await expect(cell('R-B')).toHaveText('all merged')
  await expect(cell('R-B').locator('.statepill')).toHaveCount(0)

  // Assert: a closed change still shows after it
  await expect(cell('R-C')).toContainText('all merged')
  expect(await pills('R-C')).toEqual(['1 closed'])
  await started.app.close()
})

test('the Changes header sorts by the changes that are still to do, and the review with the most comes last when ascending', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-A', { title: 'Still going', mrs: [mr(12), mr(13)] })
  seedReview(env, 'R-B', { title: 'All done', mrs: [mr(16)] })
  const fixture = { ...change(env, 12, {}), ...change(env, 13, { draft: true }), ...change(env, 16, { state: 'merged' }) }
  const started = await launch(env, fixture)
  forge = started.forge
  const page = await home(started.app)
  await expect(page.getByTestId('review-R-B').getByTestId('status-states')).toHaveText('all merged', { timeout: 10_000 })
  await expect(page.getByTestId('review-R-A').locator('.statepill')).toHaveCount(2)
  const names = async (): Promise<string[]> => (await page.locator('table.reviews tbody tr td:first-child').allTextContents()).map((t) => t.trim())

  // Act and assert
  await page.getByRole('button', { name: /^Changes/ }).click()
  expect(await names()).toEqual(['All done', 'Still going'])
  await page.getByRole('button', { name: /^Changes/ }).click()
  expect(await names()).toEqual(['Still going', 'All done'])
  await started.app.close()
})

test('the Approved, Comments and Pipelines headers sort the reviews, and the Summarised column and pills are gone', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1', { title: 'Failing one', mrs: [mr(12)] })
  seedReview(env, 'R-2', { title: 'Green one', mrs: [mr(14)] })
  const fixture = { ...change(env, 12, { discussions: openThread, pipeline: 'failed' }), ...change(env, 14, { approvedBy: ['ann'], pipeline: 'success' }) }
  const started = await launch(env, fixture)
  forge = started.forge
  const page = await home(started.app)
  await expect(page.getByTestId('review-R-2').getByTestId('status-pipeline')).toHaveText('all green', { timeout: 10_000 })
  await expect(page.getByTestId('review-R-1').getByTestId('status-pipeline')).toHaveText('1 failing')
  const names = async (): Promise<string[]> => (await page.locator('table.reviews tbody tr td:first-child').allTextContents()).map((t) => t.trim())

  // Act and assert: ascending puts the review with the worst pipeline first, and descending the best first
  await page.getByRole('button', { name: /^Pipelines/ }).click()
  expect(await names()).toEqual(['Failing one', 'Green one'])
  await page.getByRole('button', { name: /^Pipelines/ }).click()
  expect(await names()).toEqual(['Green one', 'Failing one'])

  // Act and assert: the most open comments come last when ascending
  await page.getByRole('button', { name: /^Comments/ }).click()
  expect(await names()).toEqual(['Green one', 'Failing one'])

  // Act and assert: the review with the most approved changes comes last when ascending
  await page.getByRole('button', { name: /^Approved/ }).click()
  expect(await names()).toEqual(['Failing one', 'Green one'])

  // The old status is gone
  await expect(page.getByRole('button', { name: /^Summarised/ })).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Show reviews by summarised state' })).toHaveCount(0)
  await started.app.close()
})

test('the panel of a review lists its remote changes, issues and local changes as links', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1', {
    mrs: [
      { provider: 'local', host: 'local', projectPath: '/work/api', iid: 1, branch: 'feat/x' },
      { provider: 'gitlab', host: 'gitlab.com', projectPath: 'team/backend/x', iid: 12 },
      { provider: 'github', host: 'github.com', projectPath: 'acme/docs', iid: 87 }
    ],
    issues: ['PROJ-9', 'spec-note.md']
  })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  await page.getByTestId('review-R-1').click()
  const panel = page.getByTestId('review-preview')

  // Assert: the remote changes come first, each with its address, then the local change
  const changes = panel.getByTestId('preview-changes').locator('li')
  await expect(changes).toHaveCount(3, { timeout: SHORT })
  await expect(changes.nth(0).locator('a')).toHaveText('backend/x!12')
  await expect(changes.nth(0).locator('a')).toHaveAttribute('href', 'https://gitlab.com/team/backend/x/-/merge_requests/12')
  await expect(changes.nth(1).locator('a')).toHaveAttribute('href', 'https://github.com/acme/docs/pull/87')
  await expect(changes.nth(2).getByRole('button', { name: 'feat/x' })).toHaveAttribute('title', 'Show /work/api in the file manager')

  // Assert: the Jira key and the spec file
  const issues = panel.getByTestId('preview-issues').locator('li')
  await expect(issues).toHaveCount(2)
  await expect(issues.nth(0)).toContainText('PROJ-9')
  await expect(issues.nth(1)).toContainText('spec-note.md')
  await expect(issues.nth(1)).toContainText('spec file')
  await started.app.close()
})

test('the Reviews tab shows how many reviews there are', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  seedReview(env, 'R-2', { title: 'Second review' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act and assert
  await expect(page.getByTestId('home-count-reviews')).toHaveText('2', { timeout: SHORT })
  await started.app.close()
})

test('in a window of 1100 pixels the panel stays at the right of the list, and the list needs no sideways scroll', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  seedReview(env, 'R-2', { title: 'Second review' })
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.getByTestId('review-R-1').click()

  // Assert: the panel is beside the table, and everything fits
  const table = (await page.locator('table.reviews').boundingBox())!
  const panel = (await page.getByTestId('review-preview').boundingBox())!
  await expect.poll(async () => (await page.getByTestId('review-preview').boundingBox())!.x).toBeGreaterThanOrEqual(table.x + table.width - 1)
  expect(panel.y).toBeLessThan(table.y + table.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await started.app.close()
})

test('the grid of reviews fills a wide window, and the spare room goes to the name', async () => {
  // Arrange
  const env = makeEnv()
  seedReview(env, 'R-1')
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)

  // Act
  await page.setViewportSize({ width: 2400, height: 900 })
  const table = page.locator('table.reviews')
  await expect(table).toBeVisible({ timeout: SHORT })
  const fill = await table.evaluate((t) => t.getBoundingClientRect().width / t.parentElement!.clientWidth)
  const name = (await table.locator('thead th').nth(0).boundingBox())!.width
  const issues = (await table.locator('thead th').nth(1).boundingBox())!.width

  // Assert
  expect(fill).toBeGreaterThan(0.98)
  expect(issues).toBeLessThanOrEqual(100)
  expect(name).toBeGreaterThan(issues * 3)
  await started.app.close()
})
