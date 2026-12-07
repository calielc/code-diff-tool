import { expect, test, type Page } from '@playwright/test'
import { SECTIONS_PROMPT_VERSION } from '../../src/shared/sections'
import { home, launch, makeEnv, mrFixture, openReview, seedReview, SHORT, type Env } from './naming-helpers'
import type { FakeForge } from '../fakes/fake-forge'

const KEY = 'backend/x!12'
const IDS = ['tab-mrs', 'tab-diff', 'tab-summarised', 'tab-issues', 'tab-ac']
const LABELS = ['Code changes', 'Diff', 'Summarised', 'Issues', 'Acceptance criteria']

let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

/** A saved Summarised page whose snippet points at the one changed file of the clone, so no AI tool has to run. */
function savedPage(env: Env): Record<string, string> {
  const page = {
    summary: 'The change flips one line of the only file.',
    sections: [{ id: 'flip', title: 'The line flips', text: 'The file changes from one to two.', snippets: [{ mr: KEY, path: 'f.txt', lines: [1, 1] }] }],
    restText: ''
  }
  return {
    'sections.json': JSON.stringify(page),
    'sections-basis.json': JSON.stringify({ issues: [], heads: { [KEY]: env.shas.b }, version: SECTIONS_PROMPT_VERSION })
  }
}

async function open(options: { saved?: boolean; before?: (page: Page) => Promise<void> } = {}): Promise<{ page: Page; close: () => Promise<void> }> {
  const env = makeEnv()
  seedReview(env, 'R-1', {}, options.saved ? savedPage(env) : {})
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)
  if (options.before) {
    await options.before(page)
    await page.reload()
    await expect(page.getByTestId('home-tab-reviews')).toBeVisible()
  }
  await openReview(page, 'R-1')
  return { page, close: () => started.app.close() }
}

const selected = (page: Page): Promise<string[]> =>
  page.locator('[role=tab][aria-selected=true]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid') ?? ''))

test('the tabs are in the order Code changes, Summarised, Diff, Issues, Acceptance criteria', async () => {
  const { page, close } = await open()
  await expect(page.getByTestId('tab-summarised')).toBeVisible({ timeout: SHORT })
  expect(await page.locator('[role=tab]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))).toEqual(IDS)
  const texts = await page.locator('[role=tab]').evaluateAll((els) => els.map((el) => el.querySelector('span')?.textContent ?? ''))
  expect(texts).toEqual(LABELS)
  await close()
})

test('a new review opens on Code changes', async () => {
  const { page, close } = await open()
  await expect(page.getByTestId('tab-summarised')).toBeVisible({ timeout: SHORT })
  expect(await selected(page)).toEqual(['tab-mrs'])
  await close()
})

test('the keys 1, 2, 5 and 6 select the tabs in the order of the rail, and Diff has no key', async () => {
  const { page, close } = await open()
  await expect(page.getByTestId('tab-summarised')).toBeVisible({ timeout: SHORT })
  for (const [key, id] of [
    ['1', 'tab-mrs'],
    ['2', 'tab-summarised'],
    ['5', 'tab-issues'],
    ['6', 'tab-ac']
  ]) {
    await page.keyboard.press(key)
    await expect(page.getByTestId(id)).toHaveAttribute('aria-selected', 'true', { timeout: SHORT })
  }
  await close()
})

test('Ctrl+Tab walks the tabs in order and goes from the last back to the first', async () => {
  const { page, close } = await open()
  await expect(page.getByTestId('tab-summarised')).toBeVisible({ timeout: SHORT })
  for (const id of IDS.slice(1)) {
    await page.keyboard.press('Control+Tab')
    await expect(page.getByTestId(id)).toHaveAttribute('aria-selected', 'true', { timeout: SHORT })
  }
  await page.keyboard.press('Control+Tab')
  await expect(page.getByTestId('tab-mrs')).toHaveAttribute('aria-selected', 'true')
  await close()
})

test('the Summarised tab shows the saved page of sections, and the Diff tab does not', async () => {
  const { page, close } = await open({ saved: true })
  await page.getByTestId('tab-summarised').click({ timeout: SHORT })
  await expect(page.getByTestId('sections-view')).toBeVisible({ timeout: SHORT })
  await expect(page.getByTestId('section-flip')).toBeVisible()
  await expect(page.getByTestId('section-index')).toBeVisible()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('sections-view')).toHaveCount(0)
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await page.getByTestId('tab-summarised').click()
  await expect(page.getByTestId('sections-view')).toBeVisible()
  await close()
})

test('the rail shows Summarised, Linear and Stacked under Diff, as flavors of it', async () => {
  const { page, close } = await open()
  const names = await page
    .locator('.reviewbody > .tabs > button')
    .evaluateAll((els) => els.map((el) => (el.querySelector('.tlabel')?.textContent ?? '').trim()))
  expect(names).toEqual(['Code changes', 'Diff', 'Summarised', 'Linear', 'Stacked', 'Issues', 'Acceptance criteria'])
  await page.getByTestId('flavor-mr').click()
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await expect(page.getByTestId('flavor-mr')).toHaveClass(/on/)
  await close()
})

test('the chevron of Diff folds Summarised, Linear and Stacked, and a folded Diff says which one it opens', async () => {
  const { page, close } = await open({ saved: true })
  const toggle = page.getByTestId('flavors-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('flavor-mr')).toBeVisible()
  await expect(page.getByTestId('tab-summarised')).toBeVisible()
  await expect(page.getByTestId('current-flavor')).toHaveCount(0)

  // Fold: the three flavors go, the chevron click does not open Diff, and Diff shows the flavor
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('flavor-mr')).toHaveCount(0)
  await expect(page.getByTestId('flavor-combined')).toHaveCount(0)
  await expect(page.getByTestId('tab-summarised')).toHaveCount(0)
  await expect(page.getByTestId('diff-tab')).toHaveCount(0)
  await expect(page.getByTestId('current-flavor')).toHaveText('Linear')

  // Diff itself still opens, and the keys still pick a flavor while it is folded
  await page.getByTestId('tab-diff').click()
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await page.keyboard.press('2')
  await expect(page.getByTestId('sections-view')).toBeVisible({ timeout: SHORT })
  await expect(page.getByTestId('current-flavor')).toHaveText('Summarised')

  // Open again
  await toggle.click()
  await expect(page.getByTestId('flavor-mr')).toBeVisible()
  await close()
})

test('the keys 1 to 6 follow the rail, Diff has no number, and each other item shows its number', async () => {
  const { page, close } = await open()
  const keys = await page.locator('.reviewbody > .tabs > button .tkey').allTextContents()
  expect(keys).toEqual(['1', '2', '3', '4', '5', '6'])
  await page.locator('body').click()
  await page.keyboard.press('2')
  await expect(page.getByTestId('tab-summarised')).toHaveAttribute('aria-selected', 'true', { timeout: SHORT })
  await page.keyboard.press('3')
  await expect(page.getByTestId('flavor-mr')).toHaveClass(/on/, { timeout: SHORT })
  await page.keyboard.press('6')
  await expect(page.getByTestId('tab-ac')).toHaveAttribute('aria-selected', 'true', { timeout: SHORT })
  await close()
})

test('the Diff tab has no Summarised button in its toolbar, and keeps Linear and Stacked', async () => {
  const { page, close } = await open()
  await page.getByTestId('tab-diff').click()
  await expect(page.getByRole('button', { name: 'Linear', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stacked' })).toBeVisible()
  await expect(page.getByTestId('view-summarised')).toHaveCount(0, { timeout: SHORT })
  await close()
})

test('a saved view of summarised opens the Diff tab on Linear, not on the sections', async () => {
  const { page, close } = await open({
    saved: true,
    before: (p) => p.evaluate(() => window.codeDiff.prefs.set('review:R-1', 'diff.view', 'summarised'))
  })
  await page.getByTestId('tab-diff').click()
  await expect(page.getByRole('button', { name: 'Linear', exact: true })).toHaveClass(/on/, { timeout: SHORT })
  await expect(page.getByTestId('sections-view')).toHaveCount(0)
  await expect(page.getByTestId('diff-tab')).toBeVisible()
  await close()
})
