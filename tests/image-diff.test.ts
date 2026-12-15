import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formatBytes, MAX_PREVIEW_BYTES, previewMime, sizeDelta } from '../src/shared/image-diff'

const sessions = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/main/services/session', () => ({ sessionOf: (slug: string) => sessions.get(slug) }))

const { readImageDiff } = await import('../src/main/services/images')

describe('previewMime', () => {
  it.each([
    ['a/b/logo.png', 'image/png'],
    ['photo.JPG', 'image/jpeg'],
    ['x.webp', 'image/webp'],
    ['icon.ico', 'image/x-icon']
  ])('gives the type of %s', (path, mime) => {
    expect(previewMime(path)).toBe(mime)
  })

  it.each(['logo.svg', 'photo.heic', 'doc.pdf', 'Makefile', 'dir.png/readme'])('has no preview for %s', (path) => {
    expect(previewMime(path)).toBeNull()
  })
})

describe('sizes', () => {
  it('writes a size with its unit', () => {
    expect(formatBytes(900)).toBe('900 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })

  it('writes the change in size with its sign', () => {
    expect(sizeDelta(100, 100)).toBe('')
    expect(sizeDelta(100, 2148)).toBe('+2.0 KB')
    expect(sizeDelta(2148, 100)).toBe('-2.0 KB')
  })
})

const dir = mkdtempSync(join(tmpdir(), 'codediff-image-diff-'))
const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim()
const commit = (message: string): string => {
  git('add', '-A')
  git('commit', '-qm', message)
  return git('rev-parse', 'HEAD')
}
const oldBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])
const newBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9, 9])
let base = ''
let first = ''
let head = ''

beforeAll(() => {
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@example.com')
  git('config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'logo.png'), oldBytes)
  writeFileSync(join(dir, 'gone.png'), oldBytes)
  base = commit('base')
  writeFileSync(join(dir, 'logo.png'), newBytes)
  writeFileSync(join(dir, 'fresh.png'), newBytes)
  first = commit('first')
  unlinkSync(join(dir, 'gone.png'))
  writeFileSync(join(dir, 'big.png'), Buffer.alloc(MAX_PREVIEW_BYTES + 1, 1))
  head = commit('second')
  sessions.set('review', {
    result: { mrs: [{ key: 'a/b!1', snapshot: { info: { diffRefs: { base, head }, sourceBranch: 'feature' } } }] },
    cloneOf: new Map([['a/b!1', { dir }]])
  })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const url = (bytes: Buffer): string => `data:image/png;base64,${bytes.toString('base64')}`

describe('readImageDiff', () => {
  it('gives the old and the new picture of a changed file', async () => {
    const r = await readImageDiff('review', 'a/b!1', 'logo.png', 'logo.png', 'M')

    expect(r).toEqual({ ok: true, value: { old: { bytes: oldBytes.length, url: url(oldBytes) }, new: { bytes: newBytes.length, url: url(newBytes) } } })
  })

  it('gives no old side for an added file and no new side for a deleted file', async () => {
    const added = await readImageDiff('review', 'a/b!1', 'fresh.png', 'fresh.png', 'A')
    const deleted = await readImageDiff('review', 'a/b!1', 'gone.png', 'gone.png', 'D')

    expect(added.ok && added.value.old).toBeNull()
    expect(added.ok && added.value.new?.bytes).toBe(newBytes.length)
    expect(deleted.ok && deleted.value.new).toBeNull()
    expect(deleted.ok && deleted.value.old?.url).toBe(url(oldBytes))
  })

  it('gives the size and no picture when a picture is too large', async () => {
    const r = await readImageDiff('review', 'a/b!1', 'big.png', 'big.png', 'A')

    expect(r.ok && r.value.new).toEqual({ bytes: MAX_PREVIEW_BYTES + 1, url: null })
  })

  it('reads a commit against its parent', async () => {
    const r = await readImageDiff('review', 'a/b!1', 'logo.png', 'logo.png', 'M', first)

    expect(r.ok && r.value.old?.url).toBe(url(oldBytes))
    expect(r.ok && r.value.new?.url).toBe(url(newBytes))
  })

  it('refuses a commit that is not part of the change', async () => {
    const r = await readImageDiff('review', 'a/b!1', 'logo.png', 'logo.png', 'M', 'a'.repeat(40))

    expect(r).toEqual({ ok: false, error: 'That commit is not part of this change.' })
  })

  it('refuses a file that is not a picture, and a change with no clone', async () => {
    expect((await readImageDiff('review', 'a/b!1', 'notes.txt', 'notes.txt', 'M')).ok).toBe(false)
    expect(await readImageDiff('nope', 'a/b!1', 'logo.png', 'logo.png', 'M')).toEqual({
      ok: false,
      error: 'This change has no local clone, so its pictures cannot be read.'
    })
  })
})
