import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FakeForge } from '../fakes/fake-forge'
import { home, launch, makeEnv, mrFixture, openReview, seedReview, type Env } from './naming-helpers'

let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

const EXPANDED = '.page.wide.expanded'

/** Opens the Diff tab of a review, with the pointer in the middle of the diff. */
async function openDiff(): Promise<{ page: Page; env: Env }> {
  const env = makeEnv()
  seedReview(env, 'R-1')
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)
  await page.setViewportSize({ width: 1400, height: 820 })
  await openReview(page, 'R-1')
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('tree')).toBeVisible()
  await page.mouse.move(700, 400)
  return { page, env }
}

/** Where a part is on the screen. A part that waits behind an edge has its box outside the window, apart from its strip. */
const left = async (page: Page, testId: string): Promise<number> => (await page.getByTestId(testId).boundingBox())?.x ?? -9999
const top = async (page: Page, testId: string): Promise<number> => (await page.getByTestId(testId).boundingBox())?.y ?? -9999
const treeRight = async (page: Page): Promise<number> => {
  const box = await page.getByTestId('tree').boundingBox()
  return box ? box.x + box.width : -9999
}

const savedGlobal = (env: Env): Record<string, unknown> => JSON.parse(readFileSync(join(env.ud, 'ui-prefs.json'), 'utf8')).scopes?.global ?? {}

test('the Expand button in the Diff view group makes the diff fill the window, and Restore puts the parts back', async () => {
  // Arrange
  const { page } = await openDiff()
  const button = page.getByTestId('expand-toggle')
  await expect(page.locator(EXPANDED)).toHaveCount(0)
  await expect(button).toHaveText('Expand')
  expect(await top(page, 'review-name')).toBeGreaterThan(0)
  expect(await left(page, 'tab-diff')).toBeGreaterThan(0)

  // Act
  await button.click()

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(1)
  await expect(button).toHaveText('Restore')
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => top(page, 'review-name')).toBeLessThan(0) // the header waits behind the top edge
  await expect.poll(() => left(page, 'tab-diff')).toBeLessThan(0) // so do the tabs
  await expect.poll(() => treeRight(page)).toBeLessThanOrEqual(0) // and the file tree
  const card = await page.locator('.rightcard').boundingBox()
  expect(card?.x).toBeLessThan(20) // the diff reaches the left edge of the window
  expect(card?.y).toBeLessThan(20) // and the top

  // Act
  await button.click()

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(0)
  await expect(button).toHaveText('Expand')
  await expect.poll(() => top(page, 'review-name')).toBeGreaterThan(0)
  await expect.poll(() => treeRight(page)).toBeGreaterThan(200)
})

test('the pointer on the left edge brings in the tabs and the file tree together, and the top edge brings in the header', async () => {
  // Arrange
  const { page } = await openDiff()
  await page.getByTestId('expand-toggle').click()
  await expect.poll(() => left(page, 'tab-diff')).toBeLessThan(0)

  // Act
  await page.mouse.move(3, 400)

  // Assert
  await expect.poll(() => left(page, 'tab-diff')).toBeGreaterThanOrEqual(0)
  await expect.poll(() => treeRight(page)).toBeGreaterThan(300)
  await expect(page.getByTestId('tree')).toBeVisible()

  // Act: the pointer goes back to the diff
  await page.mouse.move(700, 400)

  // Assert
  await expect.poll(() => left(page, 'tab-diff')).toBeLessThan(0)
  await expect.poll(() => treeRight(page)).toBeLessThanOrEqual(0)

  // Act: the top edge
  await page.mouse.move(700, 3)

  // Assert
  await expect.poll(() => top(page, 'review-name')).toBeGreaterThan(0)
  await page.mouse.move(700, 400)
  await expect.poll(() => top(page, 'review-name')).toBeLessThan(0)
})

test('the file tree stays while the file filter is open and while the reader types in it', async () => {
  // Arrange
  const { page } = await openDiff()
  await page.getByTestId('expand-toggle').click()
  await page.mouse.move(3, 400)
  await expect.poll(() => treeRight(page)).toBeGreaterThan(300)

  // Act: the filter popover opens, and the pointer leaves the tree
  await page.getByTestId('filters-toggle').click()
  await page.mouse.move(900, 400)
  await page.waitForTimeout(700)

  // Assert
  expect(await treeRight(page)).toBeGreaterThan(300)

  // Act: the popover closes
  await page.mouse.move(100, 400)
  await page.getByTestId('filters-toggle').click()
  await page.getByLabel('Filter files').click()
  await page.mouse.move(900, 400)
  await page.waitForTimeout(700)

  // Assert: the typing keeps the tree
  expect(await treeRight(page)).toBeGreaterThan(300)

  // Act: the focus leaves the filter box
  await page.locator('.rightscroll').click({ position: { x: 900, y: 300 } })

  // Assert
  await expect.poll(() => treeRight(page)).toBeLessThanOrEqual(0)
})

test('the e key expands and restores the diff, and does nothing while the reader types', async () => {
  // Arrange
  const { page } = await openDiff()

  // Act
  await page.keyboard.press('e')

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(1)

  // Act
  await page.keyboard.press('e')

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(0)

  // Act: an e in the file filter is a letter, not the key
  await page.getByLabel('Filter files').fill('e')

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(0)
  await expect(page.getByLabel('Filter files')).toHaveValue('e')
})

test('the other tabs keep their normal layout, and the choice is saved for every review', async () => {
  // Arrange
  const { page, env } = await openDiff()
  await page.getByTestId('expand-toggle').click()
  await expect(page.locator(EXPANDED)).toHaveCount(1)

  // Act: the tabs come in on the left edge, and the reader picks Code changes
  await page.mouse.move(3, 400)
  await expect.poll(() => left(page, 'tab-mrs')).toBeGreaterThanOrEqual(0)
  await page.getByTestId('tab-mrs').click()

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(0)
  expect(await top(page, 'review-name')).toBeGreaterThan(0)
  await expect.poll(() => savedGlobal(env)['diffExpanded']).toBe(true)

  // Act: back to the Diff tab
  await page.getByTestId('tab-diff').click()

  // Assert
  await expect(page.locator(EXPANDED)).toHaveCount(1)
})

test('the Word wrap button wraps long lines in the diff, and the choice is kept for every review', async () => {
  // Arrange
  const { page, env } = await openDiff()
  const button = page.getByTestId('wrap-toggle')
  const table = page.getByTestId('diff-table').first()
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await expect(table).not.toHaveClass(/\bwrap\b/)

  // Act
  await button.click()

  // Assert
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(table).toHaveClass(/\bwrap\b/)
  await expect.poll(() => savedGlobal(env)['wrap']).toBe(true)

  // Act: the Split and Final layouts wrap too
  await page.getByTestId('layout-side').click()
  await expect(page.getByTestId('diff-table').first()).toHaveClass(/\bwrap\b/)
  await page.getByTestId('layout-full').click()
  await expect(page.getByTestId('diff-table').first()).toHaveClass(/\bwrap\b/)

  // Act
  await button.click()

  // Assert
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('diff-table').first()).not.toHaveClass(/\bwrap\b/)
  await expect.poll(() => savedGlobal(env)['wrap']).toBe(false)
})
