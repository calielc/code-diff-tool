import { describe, expect, it } from 'vitest'
import type { PendingComment } from '../src/shared/comments'
import type { Thread, ThreadPosition } from '../src/shared/provider'
import {
  commentKindOf,
  conversationThreads,
  draftAtLine,
  fileThreads,
  isFileDraft,
  positionMatchesLine,
  threadCounts,
  threadOnFile,
  threadsAtLine
} from '../src/shared/threads'

const pos = (p: Partial<ThreadPosition>): ThreadPosition => ({ oldPath: null, newPath: null, oldLine: null, newLine: null, ...p })
const thread = (id: string, o: Partial<Thread> & { body?: string } = {}): Thread => ({
  id,
  resolvable: true,
  resolved: false,
  url: `https://x/${id}`,
  position: null,
  notes: [{ id: 1, author: 'ann', body: o.body ?? 'text', createdAt: '2026-12-01T00:00:00Z' }],
  ...o
})
const draft = (o: Partial<PendingComment>): PendingComment =>
  ({
    id: 'd',
    mr: 'a/b!1',
    diffRefs: { base: '', start: '', head: '' },
    path: 'a.ts',
    oldPath: 'a.ts',
    oldLine: null,
    newLine: null,
    body: 'x',
    ...o
  }) as PendingComment

describe('positionMatchesLine', () => {
  it('matches a new line by its new number', () => {
    expect(positionMatchesLine(pos({ newLine: 5 }), { o: null, n: 5 })).toBe(true)
    expect(positionMatchesLine(pos({ newLine: 5 }), { o: 5, n: 6 })).toBe(false)
  })

  it('matches an old line only on a line that has no new number', () => {
    expect(positionMatchesLine(pos({ oldLine: 3 }), { o: 3, n: null })).toBe(true)
    expect(positionMatchesLine(pos({ oldLine: 3 }), { o: 3, n: 3 })).toBe(false)
  })

  it('matches nothing when the position has no line', () => {
    expect(positionMatchesLine(pos({}), { o: null, n: null })).toBe(false)
  })
})

describe('threads of a file and a line', () => {
  const onNew = thread('a', { position: pos({ newPath: 'src/a.ts', newLine: 2 }) })
  const onOld = thread('b', { position: pos({ oldPath: 'src/old.ts', oldLine: 4 }) })

  it('says a thread is on a file by its new path or its old path', () => {
    expect(threadOnFile(onNew, 'src/a.ts', 'x')).toBe(true)
    expect(threadOnFile(onOld, 'src/new.ts', 'src/old.ts')).toBe(true)
    expect(threadOnFile(onNew, 'src/other.ts', 'src/other.ts')).toBe(false)
    expect(threadOnFile(thread('c'), 'src/a.ts', 'src/a.ts')).toBe(false)
  })

  it('keeps the threads of the file that sit on the line', () => {
    const all = [onNew, onOld, thread('d', { position: pos({ newPath: 'src/a.ts', newLine: 9 }) })]
    expect(threadsAtLine(all, 'src/a.ts', 'src/a.ts', { o: null, n: 2 }).map((t) => t.id)).toEqual(['a'])
    expect(threadsAtLine(all, 'src/new.ts', 'src/old.ts', { o: 4, n: null }).map((t) => t.id)).toEqual(['b'])
  })
})

describe('threads with no position', () => {
  const file = thread('f', { body: '`src/a.ts`: rename this' })
  const fileLine = thread('g', { body: '`src/a.ts`, line 4: too long' })
  const conversation = thread('h', { body: 'Looks good overall' })
  const placed = thread('i', { position: pos({ newPath: 'src/a.ts', newLine: 1 }), body: '`src/a.ts`: x' })

  it('finds the threads that name the file in their first words', () => {
    expect(fileThreads([file, fileLine, conversation, placed], 'src/a.ts').map((t) => t.id)).toEqual(['f', 'g'])
    expect(fileThreads([file], 'src/b.ts')).toEqual([])
  })

  it('leaves the conversation of the change as the rest', () => {
    expect(conversationThreads([file, fileLine, conversation, placed]).map((t) => t.id)).toEqual(['h'])
  })

  it('treats a thread with no notes as a conversation thread', () => {
    expect(conversationThreads([thread('j', { notes: [] })]).map((t) => t.id)).toEqual(['j'])
  })
})

describe('threadCounts', () => {
  it('counts the open and the total resolvable threads of a file, placed or named', () => {
    const threads = [
      thread('a', { position: pos({ newPath: 'src/a.ts', newLine: 1 }) }),
      thread('b', { position: pos({ newPath: 'src/a.ts', newLine: 2 }), resolved: true }),
      thread('c', { body: '`src/a.ts`: a file comment' }),
      thread('d', { position: pos({ newPath: 'src/a.ts', newLine: 3 }), resolvable: false }),
      thread('e', { position: pos({ newPath: 'src/z.ts', newLine: 3 }) })
    ]
    expect(threadCounts(threads, 'src/a.ts', 'src/a.ts')).toEqual({ open: 2, total: 3 })
  })
})

describe('drafts', () => {
  it('sits at a line by its new line, or by its old line on a removed line', () => {
    expect(draftAtLine(draft({ newLine: 4 }), 'a/b!1', 'a.ts', { o: null, n: 4 })).toBe(true)
    expect(draftAtLine(draft({ oldLine: 2 }), 'a/b!1', 'a.ts', { o: 2, n: null })).toBe(true)
    expect(draftAtLine(draft({ oldLine: 2 }), 'a/b!1', 'a.ts', { o: 2, n: 2 })).toBe(false)
    expect(draftAtLine(draft({ newLine: 4 }), 'a/b!2', 'a.ts', { o: null, n: 4 })).toBe(false)
    expect(draftAtLine(draft({ newLine: 4 }), 'a/b!1', 'other.ts', { o: null, n: 4 })).toBe(false)
  })

  it('is a file draft when it has a path and no line', () => {
    expect(isFileDraft(draft({}), 'a/b!1', 'a.ts')).toBe(true)
    expect(isFileDraft(draft({ newLine: 1 }), 'a/b!1', 'a.ts')).toBe(false)
    expect(isFileDraft(draft({}), 'a/b!1', 'b.ts')).toBe(false)
  })
})

describe('commentKindOf', () => {
  it.each([
    [{ resolvable: false, resolved: false }, 'notes'],
    [{ resolvable: true, resolved: false }, 'open'],
    [{ resolvable: true, resolved: true }, 'resolved']
  ] as const)('puts %j under %s', (t, kind) => {
    expect(commentKindOf(t)).toBe(kind)
  })
})
