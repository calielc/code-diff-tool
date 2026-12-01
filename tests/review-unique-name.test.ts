import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReview, renameReview, reviewDir } from '../src/main/services/reviews'
import { nameKey, reviewWithName } from '../src/shared/review'

let root: string

function seed(slug: string, title?: string): void {
  mkdirSync(reviewDir(root, slug), { recursive: true })
  writeFileSync(join(reviewDir(root, slug), 'review.json'), JSON.stringify({ ...(title ? { title } : {}), mrs: [], skipped: [], issues: [] }))
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codediff-unique-name-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('reviewWithName', () => {
  const list = [
    { slug: 'PROJ-1', title: 'Login fix' },
    { slug: 'PROJ-2', title: null }
  ]

  it('finds a review by its title, ignoring capitals and extra spaces', () => {
    expect(reviewWithName('  login   FIX ', list)).toBe('PROJ-1')
  })

  it('uses the slug as the name of a review with no title', () => {
    expect(reviewWithName('proj-2', list)).toBe('PROJ-2')
  })

  it('lets a review keep its own name', () => {
    expect(reviewWithName('Login fix', list, 'PROJ-1')).toBeNull()
  })

  it('finds nothing for a free name or an empty name', () => {
    expect(reviewWithName('Other', list)).toBeNull()
    expect(reviewWithName('   ', list)).toBeNull()
  })

  it('compares names without changing their words', () => {
    expect(nameKey(' A  B ')).toBe('a b')
  })
})

describe('a name is used by one review only', () => {
  it('refuses to create a review with the name of another one', async () => {
    seed('PROJ-1', 'Login fix')

    const result = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-9', title: 'login FIX', overwrite: false })

    expect(result).toEqual({ ok: false, error: 'A review named "login FIX" already exists. Choose another name.' })
  })

  it('refuses to save an edited review under the name of another one, and lets it keep its own', async () => {
    seed('PROJ-1', 'Login fix')
    seed('PROJ-2', 'Search')

    const clash = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-2', title: 'Login fix', overwrite: true, edit: true })
    const own = await createReview(root, { urls: 'x', issues: '', slug: 'PROJ-2', title: 'Search', overwrite: true, edit: true })

    expect(clash.ok).toBe(false)
    // The own name passes this rule and fails later, on the url that is not a change.
    expect(own).toEqual({ ok: false, error: expect.not.stringContaining('already exists') })
  })

  it('refuses to rename a review to the name of another one, and lets it keep its own', async () => {
    seed('PROJ-1', 'Login fix')
    seed('PROJ-2', 'Search')

    expect(await renameReview(root, 'PROJ-2', ' login fix ')).toEqual({ ok: false, error: 'A review named "login fix" already exists. Choose another name.' })
    expect(await renameReview(root, 'PROJ-2', 'SEARCH')).toEqual({ ok: true, value: { title: 'SEARCH' } })
  })
})
