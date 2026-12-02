import { expect, test, type Page } from '@playwright/test'
import { home, launch, makeEnv, mrFixture, readReview, reviewFolders, SHORT, type Env } from './naming-helpers'
import type { FakeForge } from '../fakes/fake-forge'

const URL_X = 'https://gitlab.com/team/backend/x/-/merge_requests/12'

let forge: FakeForge | undefined
test.afterEach(async () => {
  await forge?.close()
  forge = undefined
})

async function start(): Promise<{ env: Env; page: Page; close: () => Promise<void> }> {
  const env = makeEnv()
  const started = await launch(env, mrFixture('team/backend/x', 12, env.shas.a, env.shas.b))
  forge = started.forge
  const page = await home(started.app)
  await page.getByTestId('new-review').click()
  return { env, page, close: () => started.app.close() }
}

/** Fill the boxes, press Check and Create, and wait for the review screen. */
async function createFrom(page: Page, fields: { name?: string; title?: string; issues?: string; urls?: string }): Promise<void> {
  await expect(page.getByTestId('id')).toBeVisible({ timeout: SHORT })
  if (fields.name !== undefined) await page.getByTestId('id').fill(fields.name)
  if (fields.title !== undefined) await page.getByTestId('title').fill(fields.title)
  if (fields.issues !== undefined) await page.getByTestId('issues').fill(fields.issues)
  await page.getByTestId('urls').fill(fields.urls ?? URL_X)
  await page.getByTestId('check').click()
  await page.getByTestId('create').click()
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
}

test('the fields are ID, Title, Jira issues and MR URLs in that order, with the ID focused and no Slug', async () => {
  const { page, close } = await start()
  await expect(page.getByTestId('id')).toBeVisible({ timeout: SHORT })
  await expect(page.getByTestId('id')).toBeFocused()
  const order = await page
    .locator('[data-testid="id"], [data-testid="title"], [data-testid="issues"], [data-testid="urls"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
  expect(order).toEqual(['id', 'title', 'issues', 'urls'])
  await expect(page.getByTestId('slug')).toHaveCount(0)
  await expect(page.getByText('Slug', { exact: true })).toHaveCount(0)
  await expect(page.getByText('ID', { exact: true }).first()).toBeVisible({ timeout: SHORT })
  await expect(page.getByText('Title (optional)')).toBeVisible()
  await close()
})

test('with only an MR URL the placeholder and the created review use <repo>-<number>', async () => {
  const { env, page, close } = await start()
  await page.getByTestId('urls').fill(URL_X)
  await expect(page.getByTestId('id')).toHaveAttribute('placeholder', 'Defaults to x-12', { timeout: SHORT })
  await createFrom(page, {})
  expect(reviewFolders(env)).toEqual(['x-12'])
  expect(readReview(env, 'x-12').id).toBe('x-12')
  await close()
})

test('with no URL and no key the placeholder asks for a name', async () => {
  const { page, close } = await start()
  await expect(page.getByTestId('id')).toHaveAttribute('placeholder', 'ID of the review', { timeout: SHORT })
  await close()
})

test('a Jira key gives the name, even with an MR URL', async () => {
  const { env, page, close } = await start()
  await page.getByTestId('issues').fill('proj2813')
  await expect(page.getByTestId('id')).toHaveAttribute('placeholder', 'Defaults to PROJ-2813', { timeout: SHORT })
  await createFrom(page, { issues: 'proj2813' })
  expect(reviewFolders(env)).toEqual(['PROJ-2813'])
  expect(readReview(env, 'PROJ-2813').id).toBe('PROJ-2813')
  await close()
})

test('a typed name wins over the key and the change', async () => {
  const { env, page, close } = await start()
  await createFrom(page, { name: 'Hand-picked', issues: 'PROJ-2813' })
  expect(reviewFolders(env)).toEqual(['Hand-picked'])
  expect(readReview(env, 'Hand-picked').id).toBe('Hand-picked')
  await close()
})

test('a typed ID with spaces and a slash makes a slug and keeps the typed text as the ID', async () => {
  const { env, page, close } = await start()
  await createFrom(page, { name: '  Fix a/b login!  ' })
  expect(reviewFolders(env)).toEqual(['Fix-a-b-login'])
  expect(readReview(env, 'Fix-a-b-login').id).toBe('Fix a/b login!')
  await close()
})

test('a second review cannot use the ID of the first, in any case, and the first stays alone', async () => {
  const { env, page, close } = await start()
  await createFrom(page, { name: 'Same name' })
  const first = JSON.stringify(readReview(env, 'Same-name'))
  await page.getByRole('button', { name: '← Reviews' }).click()
  await page.getByTestId('new-review').click()
  await expect(page.getByTestId('id')).toBeVisible({ timeout: SHORT })

  await page.getByTestId('id').fill('  same   NAME ')
  await page.getByTestId('urls').fill(URL_X)

  await expect(page.getByTestId('id-taken')).toHaveText('A review with the ID "same   NAME" already exists. Choose another ID.')
  await page.getByTestId('check').click()
  await expect(page.getByTestId('create')).toHaveCount(0)
  expect(reviewFolders(env)).toEqual(['Same-name'])
  expect(JSON.stringify(readReview(env, 'Same-name'))).toBe(first)

  await page.getByTestId('id').fill('Other name')
  await expect(page.getByTestId('id-taken')).toHaveCount(0)
  await page.getByTestId('check').click()
  await page.getByTestId('create').click()
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
  expect(reviewFolders(env)).toEqual(['Other-name', 'Same-name'])
  await close()
})

test('an empty Name with nothing else shows the name error and runs no check', async () => {
  const { page, close } = await start()
  await page.getByTestId('check').click()
  await expect(page.getByTestId('id-error')).toHaveText('Enter an ID, or add an issue or a change.', { timeout: SHORT })
  await expect(page.getByTestId('check-list')).toHaveCount(0)
  await close()
})

for (const modifier of ['Shift', 'Control', 'Alt']) {
  test(`${modifier}+Enter in the URL box adds a new line and does not leave the dialog`, async () => {
    const { page, close } = await start()
    const urls = page.getByTestId('urls')
    await urls.fill(URL_X)
    await urls.press('End')
    await urls.press(`${modifier}+Enter`)
    await urls.pressSequentially('second')
    await expect(urls).toHaveValue(`${URL_X}\nsecond`)
    await expect(page.getByTestId('id')).toBeVisible()
    await expect(page.getByTestId('mrs-tab')).toHaveCount(0)
    await close()
  })
}

test('Enter in the dialog presses Check, then Create and open', async () => {
  const { page, close } = await start()
  await page.getByTestId('urls').fill(URL_X)
  await page.getByTestId('urls').press('Enter')
  await expect(page.getByTestId('check-list')).toBeVisible({ timeout: SHORT })
  await page.getByTestId('create').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('mrs-tab')).toBeVisible()
  await close()
})

test('the title is optional, shows after the ID with a dash on the home list and in the header, and two reviews may share a title', async () => {
  const { env, page, close } = await start()
  await createFrom(page, { name: 'PROJ-1', title: '  Login fix  ' })
  expect(readReview(env, 'PROJ-1').id).toBe('PROJ-1')
  expect(readReview(env, 'PROJ-1').title).toBe('Login fix')
  await expect(page.getByTestId('review-name')).toHaveText('PROJ-1 - Login fix')

  await page.getByRole('button', { name: '← Reviews' }).click()
  await expect(page.getByTestId('review-PROJ-1').locator('td').first()).toHaveText('PROJ-1 - Login fix')

  await page.getByTestId('new-review').click()
  await createFrom(page, { name: 'PROJ-2', title: 'Login fix' })
  expect(readReview(env, 'PROJ-2').title).toBe('Login fix')

  await page.getByRole('button', { name: '← Reviews' }).click()
  await page.getByTestId('new-review').click()
  await createFrom(page, { name: 'PROJ-3' })
  expect(readReview(env, 'PROJ-3').title).toBeUndefined()
  await page.getByRole('button', { name: '← Reviews' }).click()
  await expect(page.getByTestId('review-PROJ-3').locator('td').first()).toHaveText('PROJ-3')
  await close()
})

test('the ID box takes 50 characters and the title box 200, and a long title shows its first 100 with the whole title in the tooltip', async () => {
  const { env, page, close } = await start()
  await expect(page.getByTestId('id')).toHaveAttribute('maxlength', '50')
  await expect(page.getByTestId('title')).toHaveAttribute('maxlength', '200')

  const title = Array.from({ length: 200 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('')
  await createFrom(page, { name: 'PROJ-LONG', title })

  expect(readReview(env, 'PROJ-LONG').title).toBe(title)
  await expect(page.getByTestId('review-name')).toHaveText(`PROJ-LONG - ${title.slice(0, 100)}…`)
  await expect(page.getByTestId('review-name')).toHaveAttribute('title', `PROJ-LONG - ${title}`)
  await page.getByRole('button', { name: '← Reviews' }).click()
  const cell = page.getByTestId('review-PROJ-LONG').locator('td').first()
  await expect(cell).toHaveText(`PROJ-LONG - ${title.slice(0, 100)}…`)
  await expect(cell).toHaveAttribute('title', `PROJ-LONG - ${title}`)
  await close()
})
