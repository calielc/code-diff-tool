import { describe, expect, it } from 'vitest'
import type { PendingComment } from '../src/shared/comments'
import { buildDraft, findFile, findLine, formatDiff, formatFile, listFiles, listThreads, MAX_DIFF_CHARS } from '../src/shared/control-review'
import type { FileObject, Level, LineObj } from '../src/shared/diff'
import type { BuiltMr } from '../src/shared/review'

const line = (t: LineObj['t'], o: number | null, n: number | null, x: string): LineObj => ({ t, o, n, x })
const level = (hunks: LineObj[][]): Level => ({
  hunks,
  add: hunks.flat().filter((l) => l.t === '+').length,
  del: hunks.flat().filter((l) => l.t === '-').length
})
const empty = level([])

function file(path: string, hunks: LineObj[][], extra: Partial<FileObject> = {}): FileObject {
  const l = level(hunks)
  return {
    path,
    oldPath: path,
    status: 'M',
    binary: false,
    generated: false,
    levels: { raw: l, basic: l, strict: l },
    lines: ['a', 'b', 'c', 'd'],
    oldLines: null,
    ...extra
  }
}

const refs = { base: 'b', start: 's', head: 'h' }
function mr(key: string, files: FileObject[], threads: unknown[] = [], state = 'opened'): BuiltMr {
  return { key, repo: 'x', defaultBranch: 'main', noDiff: false, files, snapshot: { info: { diffRefs: refs, state }, threads } } as unknown as BuiltMr
}

// Line 1 is unchanged, line 2 was changed, line 3 is a new line, and old line 4 was removed.
const hunk = [line(' ', 1, 1, 'keep'), line('-', 2, null, 'old two'), line('+', null, 2, 'new two'), line('+', null, 3, 'extra'), line('-', 4, null, 'gone')]
const a = file('src/a.ts', [hunk])
const m1 = mr('r!1', [a, file('src/b.ts', [])])

describe('findFile', () => {
  it('finds a file by its new path or its old path', () => {
    expect(findFile([m1], 'src/a.ts')).toMatchObject({ file: a })
    const renamed = file('new.ts', [hunk], { oldPath: 'old.ts', status: 'R' })
    expect(findFile([mr('r!1', [renamed])], 'old.ts')).toMatchObject({ file: renamed })
  })

  it('says which change when two changes have the path, and refuses an unknown path or change', () => {
    const two = [m1, mr('r!2', [file('src/a.ts', [hunk])])]
    expect(findFile(two, 'src/a.ts')).toMatchObject({ error: expect.stringContaining('r!1, r!2') })
    expect(findFile(two, 'src/a.ts', 'r!2')).toMatchObject({ mr: { key: 'r!2' } })
    expect(findFile(two, 'nope.ts')).toMatchObject({ error: expect.stringContaining('list_files') })
    expect(findFile(two, 'src/a.ts', 'r!9')).toMatchObject({ error: expect.stringContaining('r!1, r!2') })
  })
})

describe('formatDiff', () => {
  it('shows the new and the old number of each line, with its mark', () => {
    const { text, truncated } = formatDiff(a, 'all')
    expect(truncated).toBe(false)
    expect(text).toContain('NEW   OLD  | line')
    expect(text).toContain('    1     1 |  keep')
    expect(text).toContain('          2 | -old two')
    expect(text).toContain('    2       | +new two')
    expect(text).toContain('+2 -2')
  })

  it('says so for a binary file, a generated file and a file with no change at the level', () => {
    expect(formatDiff(file('i.png', [], { binary: true }), 'code').text).toContain('Binary file')
    expect(formatDiff(file('g.ts', [], { generated: true }), 'code').text).toContain('Generated file')
    expect(formatDiff(file('e.ts', []), 'code').text).toContain('No changed lines at this level')
  })

  it('uses the level of the name that people know', () => {
    const f = file('c.ts', [[line('+', null, 1, 'code')]], {
      levels: { raw: level([[line('+', null, 1, 'code'), line('+', null, 2, '')]]), basic: empty, strict: level([[line('+', null, 1, 'code')]]) }
    })
    expect(formatDiff(f, 'code').text).toContain('+1 -0')
    expect(formatDiff(f, 'all').text).toContain('+2 -0')
    expect(formatDiff(f, 'mechanical').text).toContain('No changed lines')
  })

  it('cuts a long diff at a hunk and says how much is left', () => {
    const big = Array.from({ length: 40 }, (_, h) => Array.from({ length: 40 }, (_, i) => line('+', null, h * 40 + i + 1, 'x'.repeat(60))))
    const { text, truncated } = formatDiff(file('big.ts', big), 'all')
    expect(truncated).toBe(true)
    expect(text.length).toBeLessThan(MAX_DIFF_CHARS + 2000)
    expect(text).toMatch(/\d+ more hunks left out/)
  })

  it('always shows the first hunk, even when it is longer than the limit', () => {
    const huge = [Array.from({ length: 2000 }, (_, i) => line('+', null, i + 1, 'y'.repeat(80)))]
    expect(formatDiff(file('huge.ts', huge), 'all').text).toContain('@@ hunk 1 of 1 @@')
  })
})

describe('formatFile', () => {
  it('numbers the lines and takes a range', () => {
    const f = file('a.ts', [], { lines: ['one', 'two', 'three', 'four'] })
    expect(formatFile(f)).toMatchObject({ text: '1 | one\n2 | two\n3 | three\n4 | four', from: 1, to: 4, total: 4 })
    expect(formatFile(f, 2, 3)).toMatchObject({ text: '2 | two\n3 | three', from: 2, to: 3 })
  })

  it('refuses a binary, a deleted, a generated file and a start past the end', () => {
    expect(formatFile(file('i.png', [], { binary: true }))).toMatchObject({ error: expect.stringContaining('binary') })
    expect(formatFile(file('d.ts', [], { lines: null, status: 'D' }))).toMatchObject({ error: expect.stringContaining('deleted') })
    expect(formatFile(file('g.ts', [], { lines: null }))).toMatchObject({ error: expect.stringContaining('generated') })
    expect(formatFile(file('a.ts', [], { lines: ['x'] }), 5)).toMatchObject({ error: expect.stringContaining('no line 5') })
  })

  it('refuses an end that is before the start', () => {
    const f = file('a.ts', [], { lines: ['one', 'two', 'three'] })
    expect(formatFile(f, 3, 1)).toMatchObject({ error: expect.stringContaining('before from') })
    expect(formatFile(f, 1, 0)).toMatchObject({ error: expect.stringContaining('before from') })
    expect(formatFile(f, 2, 2)).toMatchObject({ text: '2 | two' })
  })

  it('gives at most 1500 lines at a time', () => {
    const f = file('long.ts', [], { lines: Array.from({ length: 4000 }, (_, i) => `l${i}`) })
    expect(formatFile(f, 1, 4000)).toMatchObject({ from: 1, to: 1500, total: 4000 })
  })
})

describe('findLine', () => {
  it('finds added and unchanged lines on the new side, and removed and unchanged lines on the old side', () => {
    expect(findLine(a, 'new', 2)?.t).toBe('+')
    expect(findLine(a, 'new', 1)?.t).toBe(' ')
    expect(findLine(a, 'old', 2)?.t).toBe('-')
    expect(findLine(a, 'old', 1)?.t).toBe(' ')
  })

  it('does not find a removed line by its number on the new side, or an added line on the old side', () => {
    expect(findLine(a, 'new', 4)).toBeUndefined()
    expect(findLine(a, 'old', 3)).toBeUndefined()
  })
})

describe('listFiles', () => {
  const drafts = { d1: { id: 'd1', mr: 'r!1', path: 'src/a.ts' } as PendingComment }
  const thread = (id: string, path: string, resolved: boolean): unknown => ({
    id,
    resolved,
    resolvable: true,
    url: '',
    notes: [],
    position: { newPath: path, oldPath: path, newLine: 2, oldLine: null }
  })
  const withThreads = mr('r!1', [a, file('src/b.ts', [])], [thread('t1', 'src/a.ts', false), thread('t2', 'src/a.ts', true)])

  it('counts the open threads and the drafts of each file, and the viewed state', () => {
    const rows = listFiles([withThreads], new Set(['mr:r!1|src/b.ts']), drafts, {})
    expect(rows[0]).toMatchObject({ path: 'src/a.ts', added: 2, removed: 2, viewed: false, openThreads: 1, drafts: 1 })
    expect(rows[1]).toMatchObject({ path: 'src/b.ts', viewed: true, openThreads: 0, drafts: 0 })
  })

  it('keeps only the unviewed files, or only one change', () => {
    expect(listFiles([withThreads], new Set(['mr:r!1|src/b.ts']), {}, { unviewedOnly: true }).map((r) => r.path)).toEqual(['src/a.ts'])
    expect(listFiles([withThreads], new Set(), {}, { mr: 'r!2' })).toEqual([])
  })
})

describe('listThreads', () => {
  const t = (id: string, resolved: boolean, newLine: number | null, oldLine: number | null): unknown => ({
    id,
    resolved,
    resolvable: true,
    url: '',
    notes: [{ id: 1, author: 'ann', body: 'hi', createdAt: 'now' }],
    position: { newPath: 'src/a.ts', oldPath: 'src/a.ts', newLine, oldLine }
  })
  const m = mr('r!1', [a], [t('t1', false, 2, null), t('t2', true, null, 4)])
  const drafts = { d1: { id: 'd1', mr: 'r!1', path: 'src/a.ts', newLine: 3, oldLine: null, body: 'check' } as PendingComment }

  it('gives the open threads and the drafts by default', () => {
    const rows = listThreads([m], drafts, {})
    expect(rows.map((r) => `${r.kind}:${r.id}`)).toEqual(['thread:t1', 'draft:d1'])
    expect(rows[0]).toMatchObject({ line: 2, side: 'new', notes: [{ author: 'ann', body: 'hi' }] })
    expect(rows[1].notes[0].author).toContain('draft')
  })

  it('gives the resolved threads on the old side, and no drafts, when asked for resolved', () => {
    const rows = listThreads([m], drafts, { state: 'resolved' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 't2', line: 4, side: 'old' })
  })

  it('filters by file and by change', () => {
    expect(listThreads([m], drafts, { state: 'all', path: 'other.ts' })).toEqual([])
    expect(listThreads([m], drafts, { state: 'all', mr: 'r!2' })).toEqual([])
    expect(listThreads([m], drafts, { state: 'all' })).toHaveLength(3)
  })
})

describe('buildDraft', () => {
  const ok = (r: ReturnType<typeof buildDraft>): ReturnType<typeof buildDraft> & { draft: PendingComment } => {
    if (!('draft' in r)) throw new Error(r.error)
    return r
  }

  it('builds a comment on an added line with only the new number, as the Diff tab does', () => {
    const { draft } = ok(buildDraft([m1], { body: ' Check this. ', path: 'src/a.ts', line: 2 }, 'id1'))
    expect(draft).toMatchObject({ id: 'id1', mr: 'r!1', path: 'src/a.ts', oldPath: 'src/a.ts', newLine: 2, oldLine: null, body: 'Check this.', diffRefs: refs })
  })

  it('builds a comment on a removed line with only the old number', () => {
    expect(ok(buildDraft([m1], { body: 'why?', path: 'src/a.ts', line: 4, side: 'old' }, 'id')).draft).toMatchObject({ oldLine: 4, newLine: null })
  })

  it('gives an unchanged line both numbers, because the host needs both', () => {
    expect(ok(buildDraft([m1], { body: 'ok?', path: 'src/a.ts', line: 1 }, 'id')).draft).toMatchObject({ oldLine: 1, newLine: 1 })
  })

  it('builds a comment on a file, and on the whole change', () => {
    expect(ok(buildDraft([m1], { body: 'file', path: 'src/a.ts' }, 'id')).draft).toMatchObject({ path: 'src/a.ts', oldLine: null, newLine: null })
    expect(ok(buildDraft([m1], { body: 'whole' }, 'id')).draft).toMatchObject({ path: null, oldPath: null, mr: 'r!1' })
  })

  it('refuses a line that the diff does not show, and says where to get one', () => {
    expect(buildDraft([m1], { body: 'x', path: 'src/a.ts', line: 99 }, 'id')).toMatchObject({ error: expect.stringContaining('NEW column') })
    expect(buildDraft([m1], { body: 'x', path: 'src/a.ts', line: 4 }, 'id')).toMatchObject({ error: expect.stringContaining('does not show') })
    expect(buildDraft([m1], { body: 'x', path: 'src/a.ts', line: 3, side: 'old' }, 'id')).toMatchObject({ error: expect.stringContaining('OLD column') })
  })

  it('refuses an empty comment, a bad line, a line with no path and a comment that is too long', () => {
    expect(buildDraft([m1], { body: '   ' }, 'id')).toMatchObject({ error: 'The comment is empty.' })
    expect(buildDraft([m1], { body: 'x', path: 'src/a.ts', line: 1.5 }, 'id')).toMatchObject({ error: expect.stringContaining('whole number') })
    expect(buildDraft([m1], { body: 'x', path: 'src/a.ts', line: 0 }, 'id')).toMatchObject({ error: expect.stringContaining('1 or more') })
    expect(buildDraft([m1], { body: 'x', line: 2 }, 'id')).toMatchObject({ error: expect.stringContaining('needs a path') })
    expect(buildDraft([m1], { body: 'x'.repeat(65_001) }, 'id')).toMatchObject({ error: expect.stringContaining('too long') })
  })

  it('asks for the change when the review has two and the comment is on the whole change', () => {
    expect(buildDraft([m1, mr('r!2', [])], { body: 'x' }, 'id')).toMatchObject({ error: expect.stringContaining('r!1, r!2') })
    expect(ok(buildDraft([m1, mr('r!2', [])], { body: 'x', mr: 'r!2' }, 'id')).draft.mr).toBe('r!2')
  })

  it('uses the change of the open file when two changes share the path, and falls back when the hint is wrong', () => {
    const two = [m1, mr('r!2', [file('src/a.ts', [hunk])])]
    expect(ok(buildDraft(two, { body: 'x', path: 'src/a.ts' }, 'id', 'r!2')).draft.mr).toBe('r!2')
    expect(ok(buildDraft([m1, mr('r!2', [])], { body: 'x', path: 'src/a.ts' }, 'id', 'r!2')).draft.mr).toBe('r!1')
    expect(buildDraft(two, { body: 'x', path: 'src/a.ts' }, 'id')).toMatchObject({ error: expect.stringContaining('more than one change') })
  })

  it('refuses a comment on a merged or a closed change', () => {
    expect(buildDraft([mr('r!3', [a], [], 'merged')], { body: 'late', path: 'src/a.ts' }, 'id')).toMatchObject({ error: expect.stringContaining('merged') })
    expect(buildDraft([mr('r!3', [a], [], 'closed')], { body: 'late' }, 'id')).toMatchObject({ error: expect.stringContaining('closed') })
  })
})
