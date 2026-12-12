import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PendingComment } from '../src/shared/comments'
import { pendingSchema, readComments, removeComment, saveComment } from '../src/main/services/comments'

const sha = (c: string): string => c.repeat(40)
const comment = (id: string, o: Partial<PendingComment> = {}): PendingComment => ({
  id,
  mr: 'a/b!1',
  diffRefs: { base: sha('a'), start: sha('b'), head: sha('c') },
  path: 'src/a.ts',
  oldPath: 'src/a.ts',
  oldLine: null,
  newLine: 3,
  body: 'Check this.',
  ...o
})

let root = ''
const dir = (): string => join(root, '.code-diff', 'reviews', 'rev')
const file = (): string => join(dir(), 'comments.json')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codediff-comments-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('pendingSchema', () => {
  it('accepts a comment on a line, on a file and on the whole change', () => {
    expect(pendingSchema.safeParse(comment('c1')).success).toBe(true)
    expect(pendingSchema.safeParse(comment('c2', { newLine: null })).success).toBe(true)
    expect(pendingSchema.safeParse(comment('c3', { path: null, oldPath: null, newLine: null })).success).toBe(true)
  })

  it.each([
    ['an id with a slash', comment('a/b')],
    ['a commit id that is not 40 hex characters', comment('c', { diffRefs: { base: 'abc', start: sha('b'), head: sha('c') } })],
    ['a line that is not positive', comment('c', { newLine: 0 })],
    ['a body that is too long', comment('c', { body: 'x'.repeat(65_537) })],
    ['a severity that is not known', comment('c', { claude: { skill: null, lens: 'x', severity: 'fatal' as 'blocking' } })]
  ])('refuses %s', (_name, value) => {
    expect(pendingSchema.safeParse(value).success).toBe(false)
  })
})

describe('readComments', () => {
  it('is empty when there is no file, and for a file that is not JSON', async () => {
    expect(await readComments(root, 'rev')).toEqual({})
    mkdirSync(dir(), { recursive: true })
    writeFileSync(file(), '{ broken')
    expect(await readComments(root, 'rev')).toEqual({})
  })

  it('drops a comment that fails its schema, and one saved under another id', async () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(file(), JSON.stringify({ good: comment('good'), bad: { id: 'bad' }, wrong: comment('other') }))
    expect(Object.keys(await readComments(root, 'rev'))).toEqual(['good'])
  })
})

describe('saveComment and removeComment', () => {
  it('saves a comment, and replaces it when it is saved again', async () => {
    await saveComment(root, 'rev', comment('c1'))
    await saveComment(root, 'rev', comment('c1', { body: 'Changed.' }))
    const all = await readComments(root, 'rev')
    expect(Object.keys(all)).toEqual(['c1'])
    expect(all['c1']?.body).toBe('Changed.')
    expect(readdirSync(dir())).toEqual(['comments.json'])
  })

  it('keeps the comments of a review apart from another review', async () => {
    await saveComment(root, 'rev', comment('c1'))
    await saveComment(root, 'other', comment('c2'))
    expect(Object.keys(await readComments(root, 'rev'))).toEqual(['c1'])
    expect(Object.keys(await readComments(root, 'other'))).toEqual(['c2'])
  })

  it('keeps every comment when saves start together', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => saveComment(root, 'rev', comment(`c${i}`))))
    expect(Object.keys(await readComments(root, 'rev')).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`).sort())
  })

  it('removes one comment and leaves the others', async () => {
    await saveComment(root, 'rev', comment('c1'))
    await saveComment(root, 'rev', comment('c2'))
    await removeComment(root, 'rev', 'c1')
    expect(Object.keys(await readComments(root, 'rev'))).toEqual(['c2'])
  })

  it('does not write when the comment is not there', async () => {
    await saveComment(root, 'rev', comment('c1'))
    const before = readFileSync(file(), 'utf8')
    await removeComment(root, 'rev', 'never-saved')
    expect(readFileSync(file(), 'utf8')).toBe(before)
    await removeComment(root, 'no-review', 'c1')
    expect(readdirSync(join(root, '.code-diff', 'reviews'))).toEqual(['rev'])
  })
})
