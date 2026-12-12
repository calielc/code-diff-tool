import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReview, listReviews, readReviewFile, renameReview, reviewDir } from '../src/main/services/reviews'
import { idKey, reviewId, reviewLabel, reviewLabelFull, reviewLabelTip, reviewWithId } from '../src/shared/review'

let root: string

/** A review file in the new format, with an ID and maybe a title. */
function seed(slug: string, id?: string, title?: string): void {
  mkdirSync(reviewDir(root, slug), { recursive: true })
  writeFileSync(
    join(reviewDir(root, slug), 'review.json'),
    JSON.stringify({ ...(id ? { id } : {}), ...(title ? { title } : {}), mrs: [], skipped: [], issues: [] })
  )
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codediff-unique-id-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('reviewWithId', () => {
  const list = [
    { slug: 'PROJ-1', id: 'Login fix' },
    { slug: 'PROJ-2', id: 'PROJ-2' }
  ]

  it('finds a review by its ID, ignoring capitals and extra spaces', () => {
    expect(reviewWithId('  login   FIX ', list)).toBe('PROJ-1')
  })

  it('lets a review keep its own ID', () => {
    expect(reviewWithId('Login fix', list, 'PROJ-1')).toBeNull()
  })

  it('finds nothing for a free ID or an empty ID', () => {
    expect(reviewWithId('Other', list)).toBeNull()
    expect(reviewWithId('   ', list)).toBeNull()
  })

  it('compares IDs without changing their words', () => {
    expect(idKey(' A  B ')).toBe('a b')
  })
})

describe('the label of a review', () => {
  it('is the ID, and after a dash the title when there is one', () => {
    expect(reviewLabel('PROJ-1', 'Login fix')).toBe('PROJ-1 - Login fix')
    expect(reviewLabel('PROJ-1', null)).toBe('PROJ-1')
    expect(reviewLabel('PROJ-1', '   ')).toBe('PROJ-1')
    expect(reviewLabel('PROJ-1')).toBe('PROJ-1')
  })

  it('falls back to the slug when a file has no ID', () => {
    expect(reviewId('R-1', null)).toBe('R-1')
    expect(reviewId('R-1', { id: ' ' })).toBe('R-1')
    expect(reviewId('R-1', { id: 'PROJ-1' })).toBe('PROJ-1')
  })
})

describe('an ID is used by one review only', () => {
  it('refuses to create a review with the ID of another one, whatever the title', async () => {
    seed('PROJ-1', 'Login fix')

    const result = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-9', id: 'login FIX', title: 'Another title', overwrite: false })

    expect(result).toEqual({ ok: false, error: 'A review with the ID "login FIX" already exists. Choose another ID.' })
  })

  it('lets two reviews share a title, because only the ID is unique', async () => {
    seed('PROJ-1', 'PROJ-1', 'Same title')
    seed('PROJ-2', 'PROJ-2', 'Same title')

    const list = await listReviews(root, [])

    expect(list.map((r) => [r.id, r.title])).toEqual([
      ['PROJ-1', 'Same title'],
      ['PROJ-2', 'Same title']
    ])
  })

  it('refuses to save an edited review under the ID of another one, and lets it keep its own', async () => {
    seed('PROJ-1', 'Login fix')
    seed('PROJ-2', 'Search')

    const clash = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-2', id: 'Login fix', overwrite: true, edit: true })
    const own = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-2', id: 'Search', title: 'New title', overwrite: true, edit: true })

    expect(clash.ok).toBe(false)
    // The own ID passes this rule and fails later, on the url that is not a change.
    expect(own).toEqual({ ok: false, error: expect.not.stringContaining('already exists') })
  })

  it('refuses to rename a review to the ID of another one, and lets it keep its own', async () => {
    seed('PROJ-1', 'Login fix')
    seed('PROJ-2', 'Search')

    expect(await renameReview(root, 'PROJ-2', ' login fix ')).toEqual({
      ok: false,
      error: 'A review with the ID "login fix" already exists. Choose another ID.'
    })
    expect(await renameReview(root, 'PROJ-2', 'SEARCH')).toEqual({ ok: true, value: { id: 'SEARCH' } })
  })
})

describe('a review file from before the ID existed', () => {
  it('reads its old title as the ID and has no title', async () => {
    mkdirSync(reviewDir(root, 'OLD-1'), { recursive: true })
    writeFileSync(join(reviewDir(root, 'OLD-1'), 'review.json'), JSON.stringify({ title: 'Old name', mrs: [], skipped: [], issues: [] }))

    const read = await readReviewFile(root, 'OLD-1')
    const [summary] = await listReviews(root, [])

    expect(read.ok && [read.value.id, read.value.title]).toEqual(['Old name', undefined])
    expect([summary.id, summary.title]).toEqual(['Old name', null])
  })

  it('reads the slug as the ID when the file has neither', async () => {
    seed('BARE-1')

    const [summary] = await listReviews(root, [])

    expect([summary.id, summary.title]).toEqual(['BARE-1', null])
  })

  it('counts its old name as its ID for the rule', async () => {
    mkdirSync(reviewDir(root, 'OLD-1'), { recursive: true })
    writeFileSync(join(reviewDir(root, 'OLD-1'), 'review.json'), JSON.stringify({ title: 'Old name', mrs: [], skipped: [], issues: [] }))

    const result = await createReview(root, { urls: 'x', issues: '', slug: 'NEW-1', id: 'old NAME', overwrite: false })

    expect(result.ok).toBe(false)
    expect(readFileSync(join(reviewDir(root, 'OLD-1'), 'review.json'), 'utf8')).toContain('Old name')
  })
})

describe('the limits of the ID and of the title', () => {
  it('shows the first 100 characters of a long title with an ellipsis, and the whole title in the full label', () => {
    const title = 'T'.repeat(200)

    expect(reviewLabel('PROJ-1', title)).toBe(`PROJ-1 - ${'T'.repeat(100)}…`)
    expect(reviewLabelFull('PROJ-1', title)).toBe(`PROJ-1 - ${title}`)
  })

  it('shows a title of 100 characters or less whole', () => {
    expect(reviewLabel('PROJ-1', 'T'.repeat(100))).toBe(`PROJ-1 - ${'T'.repeat(100)}`)
    expect(reviewLabel('PROJ-1', 'short')).toBe('PROJ-1 - short')
    expect(reviewLabelTip('PROJ-1', 'short')).toBeUndefined()
    expect(reviewLabelTip('PROJ-1', 'T'.repeat(101))).toBe(`PROJ-1 - ${'T'.repeat(101)}`)
  })

  it('refuses to create a review with an ID of more than 50 characters or a title of more than 200', async () => {
    const longId = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-9', id: 'i'.repeat(51), overwrite: false })
    const longTitle = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-9', id: 'PROJ-9', title: 't'.repeat(201), overwrite: false })

    expect(longId).toEqual({ ok: false, error: 'The ID can have at most 50 characters.' })
    expect(longTitle).toEqual({ ok: false, error: 'The title can have at most 200 characters.' })
  })

  it('lets an edited review keep an ID that is longer than the limit, but not change to another long one', async () => {
    const old = 'o'.repeat(80)
    seed('OLD-1', old)

    const same = await createReview(root, { urls: 'x', issues: '', slug: 'OLD-1', id: old, overwrite: true, edit: true })
    const other = await createReview(root, { urls: 'x', issues: '', slug: 'OLD-1', id: 'p'.repeat(80), overwrite: true, edit: true })

    // The same ID passes the length rule and fails later, on the url that is not a change.
    expect(same).toEqual({ ok: false, error: expect.not.stringContaining('at most') })
    expect(other).toEqual({ ok: false, error: 'The ID can have at most 50 characters.' })
  })
})
