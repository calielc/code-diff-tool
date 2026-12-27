import { describe, expect, it } from 'vitest'
import { composeChanges, findReview, readLocalChanges, readStrings, suggestId } from '../src/shared/control-reviews'
import { parseUrlBox } from '../src/shared/review'

const reviews = [
  { slug: 'PROJ-1', id: 'PROJ-1', title: 'Login fix' },
  { slug: 'PROJ-2', id: 'PROJ-2', title: 'Logout fix' },
  { slug: 'old', id: 'Billing work', title: null }
]

describe('findReview', () => {
  it('finds a review by its folder name or its ID, ignoring capitals and extra spaces', () => {
    expect(findReview(reviews, 'old')).toMatchObject({ slug: 'old' })
    expect(findReview(reviews, ' proj-1 ')).toMatchObject({ slug: 'PROJ-1' })
    expect(findReview(reviews, 'billing   WORK')).toMatchObject({ slug: 'old' })
  })

  it('finds a review by a part of its ID or its title when only one fits', () => {
    expect(findReview(reviews, 'billing')).toMatchObject({ slug: 'old' })
    expect(findReview(reviews, 'login fix')).toMatchObject({ slug: 'PROJ-1' })
    expect(findReview(reviews, 'logout')).toMatchObject({ slug: 'PROJ-2' })
  })

  it('refuses a part that fits two reviews, and names them', () => {
    expect(findReview(reviews, 'fix')).toMatchObject({ error: expect.stringContaining('PROJ-1, PROJ-2') })
    expect(findReview(reviews, 'proj')).toMatchObject({ error: expect.stringContaining('more than one') })
  })

  it('prefers an exact ID over a part of another', () => {
    const two = [...reviews, { slug: 'PROJ-1-b', id: 'PROJ-1 retry', title: null }]
    expect(findReview(two, 'PROJ-1')).toMatchObject({ slug: 'PROJ-1' })
  })

  it('gives the list of reviews when nothing fits, or when the name is empty', () => {
    expect(findReview(reviews, 'nothing')).toMatchObject({ error: expect.stringContaining('PROJ-1, PROJ-2, Billing work') })
    expect(findReview(reviews, '  ')).toMatchObject({ error: expect.stringContaining('Say which review') })
    expect(findReview([], 'x')).toMatchObject({ error: expect.stringContaining('none') })
  })

  it('refuses when two reviews have the same ID', () => {
    const dup = [
      { slug: 'a', id: 'Same', title: null },
      { slug: 'b', id: 'same', title: null }
    ]
    expect(findReview(dup, 'same')).toMatchObject({ error: expect.stringContaining('slug') })
    expect(findReview(dup, 'b')).toMatchObject({ slug: 'b' })
  })
})

describe('readLocalChanges', () => {
  it('reads folders with their options and trims them', () => {
    expect(readLocalChanges([{ folder: ' /a/b ', branch: ' feat ', base: 'main', uncommitted: true }, { folder: '/c' }])).toEqual([
      { folder: '/a/b', branch: 'feat', base: 'main', uncommitted: true },
      { folder: '/c' }
    ])
    expect(readLocalChanges(undefined)).toEqual([])
  })

  it('refuses a wrong shape, with the place of the problem', () => {
    expect(readLocalChanges('x')).toMatchObject({ error: expect.stringContaining('list') })
    expect(readLocalChanges(['/a'])).toMatchObject({ error: expect.stringContaining('local_changes[0]') })
    expect(readLocalChanges([{}])).toMatchObject({ error: expect.stringContaining('needs a folder') })
    expect(readLocalChanges([{ folder: '/a', color: 'red' }])).toMatchObject({ error: expect.stringContaining('unknown field: color') })
    expect(readLocalChanges([{ folder: '/a', branch: 3 }])).toMatchObject({ error: expect.stringContaining('branch must be a string') })
    expect(readLocalChanges([{ folder: '/a', uncommitted: 'yes' }])).toMatchObject({ error: expect.stringContaining('true or false') })
  })
})

describe('readStrings', () => {
  it('reads a list, trims it and drops empty items', () => {
    expect(readStrings([' a ', '', 'b'], 'x')).toEqual(['a', 'b'])
    expect(readStrings(undefined, 'x')).toEqual([])
  })

  it('refuses anything that is not a list of strings, and names the argument', () => {
    expect(readStrings('a', 'change_urls')).toMatchObject({ error: 'change_urls must be a list of strings.' })
    expect(readStrings([1], 'issues')).toMatchObject({ error: 'issues must be a list of strings.' })
  })
})

describe('composeChanges', () => {
  it('writes one line for each change, in the form that the app reads from its form', () => {
    const r = composeChanges(
      ['https://gitlab.com/team/api/-/merge_requests/7'],
      [{ folder: '/code/app', branch: 'feat', base: 'main', uncommitted: true }, { folder: '/code/other' }]
    )
    if ('error' in r) throw new Error(r.error)
    expect(r.count).toBe(3)
    expect(r.text.split('\n')).toEqual(['https://gitlab.com/team/api/-/merge_requests/7', '/code/app#main..feat?wip', '/code/other'])
    // The app reads the text back as the same three changes.
    const parsed = parseUrlBox(r.text)
    expect(parsed.errors).toEqual([])
    expect(parsed.refs.map((x) => x.provider)).toEqual(['gitlab', 'local', 'local'])
    expect(parsed.refs[1]).toMatchObject({ project: '/code/app', branch: 'feat', base: 'main', uncommitted: true })
  })

  it('takes the branch that is checked out when only the folder is given', () => {
    const r = composeChanges([], [{ folder: '/code/app/' }])
    expect(r).toEqual({ text: '/code/app', count: 1 })
  })

  it('refuses an address that is not a merge request or a pull request', () => {
    expect(composeChanges(['https://example.com/x'], [])).toMatchObject({ error: expect.stringContaining('not the address') })
  })

  it('refuses a folder that is not a full path, or that the app could not read back', () => {
    expect(composeChanges([], [{ folder: 'code/app' }])).toMatchObject({ error: expect.stringContaining('full path') })
    expect(composeChanges([], [{ folder: '/code/a#b' }])).toMatchObject({ error: expect.stringContaining('cannot be used') })
    expect(composeChanges([], [{ folder: '/code/a\nb' }])).toMatchObject({ error: expect.stringContaining('cannot be used') })
  })

  it('refuses a bad branch name, and a base with no branch', () => {
    expect(composeChanges([], [{ folder: '/a', branch: 'a b' }])).toMatchObject({ error: expect.stringContaining('not a branch name') })
    expect(composeChanges([], [{ folder: '/a', branch: 'a..b' }])).toMatchObject({ error: expect.stringContaining('not a branch name') })
    expect(composeChanges([], [{ folder: '/a', branch: 'x?wip' }])).toMatchObject({ error: expect.stringContaining('not a branch name') })
    expect(composeChanges([], [{ folder: '/a', base: 'main' }])).toMatchObject({ error: expect.stringContaining('needs a branch') })
  })

  it('gives zero changes for nothing', () => {
    expect(composeChanges([], [])).toEqual({ text: '', count: 0 })
  })
})

describe('suggestId', () => {
  it('uses the first issue key, written as the app writes it', () => {
    expect(suggestId(['proj2813', 'X-1'], [])).toBe('PROJ-2813')
    expect(suggestId(['not a key', 'abc-4'], [])).toBe('ABC-4')
  })

  it('falls back to the first change as repository and number', () => {
    expect(suggestId([], ['https://gitlab.com/team/backend/x/-/merge_requests/12'])).toBe('x-12')
  })

  it('gives null when there is nothing to name it by', () => {
    expect(suggestId([], [])).toBeNull()
    expect(suggestId(['nope'], ['bad'])).toBeNull()
  })
})
