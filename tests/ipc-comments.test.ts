import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  state: { workspaceRoot: '/ws' } as { workspaceRoot?: string },
  mrs: { ok: true, value: new Map() } as { ok: boolean; value?: Map<string, { ref: object }>; error?: string },
  readComments: vi.fn(),
  saveComment: vi.fn(),
  removeComment: vi.fn(),
  postComment: vi.fn(),
  deleteNote: vi.fn(),
  editNote: vi.fn(),
  resolveThread: vi.fn(),
  submitReview: vi.fn(),
  readThreads: vi.fn(),
  startWatch: vi.fn(),
  stopWatch: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) } }))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state }))
vi.mock('../src/main/services/review-context', () => ({ reviewMrs: async () => world.mrs }))
vi.mock('../src/main/services/comments', async (original) => ({
  ...(await original<object>()),
  readComments: (...a: unknown[]) => world.readComments(...a),
  saveComment: (...a: unknown[]) => world.saveComment(...a),
  removeComment: (...a: unknown[]) => world.removeComment(...a)
}))
vi.mock('../src/main/clients/writes', () => ({
  postComment: (...a: unknown[]) => world.postComment(...a),
  deleteNote: (...a: unknown[]) => world.deleteNote(...a),
  editNote: (...a: unknown[]) => world.editNote(...a),
  resolveThread: (...a: unknown[]) => world.resolveThread(...a),
  submitReview: (...a: unknown[]) => world.submitReview(...a)
}))
vi.mock('../src/main/clients/forge', () => ({ readThreads: (...a: unknown[]) => world.readThreads(...a) }))
vi.mock('../src/main/services/watcher', () => ({
  startWatch: (...a: unknown[]) => world.startWatch(...a),
  stopWatch: (...a: unknown[]) => world.stopWatch(...a)
}))

const { registerCommentHandlers } = await import('../src/main/ipc/comments')

const sha = (c: string): string => c.repeat(40)
const ref = { provider: 'gitlab', host: 'gitlab.com', project: 'a/b', iid: 1 }
const comment = (id = 'c1', mr = 'a/b!1'): object => ({
  id,
  mr,
  diffRefs: { base: sha('a'), start: sha('b'), head: sha('c') },
  path: 'src/a.ts',
  oldPath: 'src/a.ts',
  oldLine: null,
  newLine: 3,
  body: 'Check.'
})
const NOT_IN_REVIEW = (mr: string): object => ({ ok: false, error: `Not a change request of this review: ${mr}.` })
const NO_ROOT = { ok: false, error: 'No workspace root is set. Open Prerequisites.' }

beforeEach(() => {
  world.handlers.clear()
  world.state = { workspaceRoot: '/ws' }
  world.mrs = { ok: true, value: new Map([['a/b!1', { ref }]]) }
  for (const fn of [
    world.readComments,
    world.saveComment,
    world.removeComment,
    world.postComment,
    world.deleteNote,
    world.editNote,
    world.resolveThread,
    world.submitReview,
    world.readThreads,
    world.startWatch,
    world.stopWatch
  ])
    fn.mockReset()
  world.readComments.mockResolvedValue({})
  world.removeComment.mockResolvedValue(undefined)
  world.readThreads.mockResolvedValue({ threads: [{ id: 't' }], people: {} })
  world.submitReview.mockResolvedValue({})
  allowApp()
  registerCommentHandlers()
})

describe('every handler of a review', () => {
  const calls: [string, string, unknown][] = [
    ['commentsSave', CH.commentsSave, { slug: 'rev', comment: comment() }],
    ['commentsRemove', CH.commentsRemove, { slug: 'rev', id: 'c1' }],
    ['commentsPost', CH.commentsPost, { slug: 'rev', comment: comment(), draft: true }],
    ['notesDelete', CH.notesDelete, { slug: 'rev', mr: 'a/b!1', noteId: 1 }],
    ['notesEdit', CH.notesEdit, { slug: 'rev', mr: 'a/b!1', noteId: 1, body: 'x' }],
    ['threadsRead', CH.threadsRead, { slug: 'rev', mr: 'a/b!1' }],
    ['threadsResolve', CH.threadsResolve, { slug: 'rev', mr: 'a/b!1', thread: sha('d'), resolved: true }],
    ['reviewSubmit', CH.reviewSubmit, { slug: 'rev', approve: [], unapprove: [], requestChanges: [], summaries: {}, ready: [], draft: [] }]
  ]

  it.each(calls)('%s says so when no root is saved', async (_name, channel, arg) => {
    world.state = {}
    expect(await invoke(world.handlers, channel, arg)).toEqual(NO_ROOT)
  })

  it.each(calls)('%s gives the error of a review that cannot be read', async (_name, channel, arg) => {
    world.mrs = { ok: false, error: 'No such review.' }
    expect(await invoke(world.handlers, channel, arg)).toEqual({ ok: false, error: 'No such review.' })
  })

  it.each(calls.filter(([name]) => name !== 'commentsRemove' && name !== 'reviewSubmit'))(
    '%s refuses a change that is not in the review',
    async (_name, channel, arg) => {
      const other = { ...(arg as object), mr: 'x/y!9' } as { comment?: { mr: string } }
      if (other.comment) other.comment = { ...other.comment, mr: 'x/y!9' }
      expect(await invoke(world.handlers, channel, other)).toEqual(NOT_IN_REVIEW('x/y!9'))
    }
  )
})

describe('comments:list, save and remove', () => {
  it('lists the drafts of the review, and none when the review cannot be read', async () => {
    world.readComments.mockResolvedValue({ c1: {} })
    expect(await invoke(world.handlers, CH.commentsList, 'rev')).toEqual({ c1: {} })
    world.mrs = { ok: false }
    expect(await invoke(world.handlers, CH.commentsList, 'rev')).toEqual({})
  })

  it('saves a draft on a change of the review', async () => {
    expect(await invoke(world.handlers, CH.commentsSave, { slug: 'rev', comment: comment() })).toEqual({ ok: true, value: true })
    expect(world.saveComment).toHaveBeenCalledWith('/ws', 'rev', expect.objectContaining({ id: 'c1' }))
  })

  it('does not save a draft on a change that is not in the review', async () => {
    await invoke(world.handlers, CH.commentsSave, { slug: 'rev', comment: comment('c1', 'x/y!9') })
    expect(world.saveComment).not.toHaveBeenCalled()
  })

  it.each([
    ['a body that is too long', { ...comment(), body: 'x'.repeat(65_537) }],
    ['an id with a slash', comment('a/b')],
    ['a commit that is not 40 hex characters', { ...comment(), diffRefs: { base: 'a', start: 'b', head: 'c' } }]
  ])('refuses %s', async (_name, bad) => {
    await expect(invoke(world.handlers, CH.commentsSave, { slug: 'rev', comment: bad })).rejects.toThrow()
    expect(world.saveComment).not.toHaveBeenCalled()
  })

  it('removes a draft', async () => {
    expect(await invoke(world.handlers, CH.commentsRemove, { slug: 'rev', id: 'c1' })).toEqual({ ok: true, value: true })
    expect(world.removeComment).toHaveBeenCalledWith('/ws', 'rev', 'c1')
    await expect(invoke(world.handlers, CH.commentsRemove, { slug: 'rev', id: 'a/b' })).rejects.toThrow()
  })
})

describe('comments:post', () => {
  const post = (draft: boolean): Promise<unknown> => invoke(world.handlers, CH.commentsPost, { slug: 'rev', comment: comment(), draft })

  it('posts the comment, removes the draft and reads the threads back', async () => {
    expect(await post(true)).toEqual({ ok: true, value: { threads: [{ id: 't' }], people: {}, readBack: true } })
    expect(world.postComment).toHaveBeenCalledWith(ref, expect.objectContaining({ id: 'c1' }))
    expect(world.removeComment).toHaveBeenCalledWith('/ws', 'rev', 'c1')
  })

  it('keeps the draft when the comment is not a draft', async () => {
    await post(false)
    expect(world.removeComment).not.toHaveBeenCalled()
  })

  it('gives the error and keeps the draft when the post fails', async () => {
    world.postComment.mockRejectedValue(new Error('403 Forbidden'))
    expect(await post(true)).toEqual({ ok: false, error: '403 Forbidden' })
    world.postComment.mockRejectedValue('plain text')
    expect(await post(true)).toEqual({ ok: false, error: 'plain text' })
    expect(world.removeComment).not.toHaveBeenCalled()
  })

  it('still reports success when the draft cannot be removed after the post, so the window never posts twice', async () => {
    world.removeComment.mockRejectedValue(new Error('disk full'))
    expect(await post(true)).toMatchObject({ ok: true })
  })

  it('still reports success when the threads cannot be read back, and says so', async () => {
    world.readThreads.mockRejectedValue(new Error('down'))
    expect(await post(true)).toEqual({ ok: true, value: { threads: [], people: {}, readBack: false } })
  })
})

describe('notes and threads', () => {
  it('deletes a note and reads the threads back, and gives the error when it fails', async () => {
    expect(await invoke(world.handlers, CH.notesDelete, { slug: 'rev', mr: 'a/b!1', noteId: 7 })).toMatchObject({ ok: true, value: { readBack: true } })
    expect(world.deleteNote).toHaveBeenCalledWith(ref, 7)
    world.deleteNote.mockRejectedValue(new Error('404'))
    expect(await invoke(world.handlers, CH.notesDelete, { slug: 'rev', mr: 'a/b!1', noteId: 7 })).toEqual({ ok: false, error: '404' })
  })

  it('edits a note with the text trimmed, and gives the error when it fails', async () => {
    expect(await invoke(world.handlers, CH.notesEdit, { slug: 'rev', mr: 'a/b!1', noteId: 7, body: '  new text  ' })).toMatchObject({ ok: true })
    expect(world.editNote).toHaveBeenCalledWith(ref, 7, 'new text')
    world.editNote.mockRejectedValue(new Error('locked'))
    expect(await invoke(world.handlers, CH.notesEdit, { slug: 'rev', mr: 'a/b!1', noteId: 7, body: 'x' })).toEqual({ ok: false, error: 'locked' })
  })

  it.each([
    ['a note number that is not positive', CH.notesDelete, { slug: 'rev', mr: 'a/b!1', noteId: 0 }],
    ['an empty text', CH.notesEdit, { slug: 'rev', mr: 'a/b!1', noteId: 1, body: '   ' }],
    ['a text that is too long', CH.notesEdit, { slug: 'rev', mr: 'a/b!1', noteId: 1, body: 'x'.repeat(65_537) }]
  ])('refuses %s', async (_name, channel, arg) => {
    await expect(invoke(world.handlers, channel, arg)).rejects.toThrow()
    expect(world.deleteNote).not.toHaveBeenCalled()
    expect(world.editNote).not.toHaveBeenCalled()
  })

  it('reads the threads of a change', async () => {
    expect(await invoke(world.handlers, CH.threadsRead, { slug: 'rev', mr: 'a/b!1' })).toEqual({
      ok: true,
      value: { threads: [{ id: 't' }], people: {}, readBack: true }
    })
  })

  it('resolves and reopens a thread by a valid thread id', async () => {
    expect(await invoke(world.handlers, CH.threadsResolve, { slug: 'rev', mr: 'a/b!1', thread: sha('d'), resolved: true })).toEqual({ ok: true, value: true })
    expect(world.resolveThread).toHaveBeenCalledWith(ref, sha('d'), true)
    await invoke(world.handlers, CH.threadsResolve, { slug: 'rev', mr: 'a/b!1', thread: sha('d'), resolved: false })
    expect(world.resolveThread).toHaveBeenLastCalledWith(ref, sha('d'), false)
  })

  it('does not call the forge with a thread id of the wrong shape', async () => {
    expect(await invoke(world.handlers, CH.threadsResolve, { slug: 'rev', mr: 'a/b!1', thread: 'not-a-thread', resolved: true })).toEqual({
      ok: false,
      error: 'This is not a thread id.'
    })
    expect(world.resolveThread).not.toHaveBeenCalled()
  })

  it('gives the error when the forge refuses', async () => {
    world.resolveThread.mockRejectedValue(new Error('403'))
    expect(await invoke(world.handlers, CH.threadsResolve, { slug: 'rev', mr: 'a/b!1', thread: sha('d'), resolved: true })).toEqual({ ok: false, error: '403' })
  })
})

describe('review:submit', () => {
  const input = { slug: 'rev', approve: ['a/b!1'], unapprove: [], requestChanges: [], summaries: { 'a/b!1': 'Looks good.' }, ready: [], draft: [] }

  it('submits with the references of the changes of the review', async () => {
    world.submitReview.mockResolvedValue({ 'a/b!1': 'ok' })
    expect(await invoke(world.handlers, CH.reviewSubmit, input)).toEqual({ ok: true, value: { 'a/b!1': 'ok' } })
    const [sent, refs] = world.submitReview.mock.calls[0] as [object, Map<string, object>]
    expect(sent).toMatchObject({ slug: 'rev', approve: ['a/b!1'] })
    expect(refs).toEqual(new Map([['a/b!1', ref]]))
  })

  it.each([
    ['approve', { approve: ['x/y!9'] }],
    ['unapprove', { unapprove: ['x/y!9'] }],
    ['requestChanges', { requestChanges: ['x/y!9'] }],
    ['summaries', { summaries: { 'x/y!9': 'hi' } }],
    ['ready', { ready: ['x/y!9'] }],
    ['draft', { draft: ['x/y!9'] }],
    ['reopen', { reopen: ['x/y!9'] }]
  ])('refuses the whole submission when %s names a change that is not in the review, before anything posts', async (_name, extra) => {
    const r = await invoke(world.handlers, CH.reviewSubmit, { ...input, ...extra })
    expect(r).toEqual({ ok: false, error: 'Not a change request of this review: x/y!9.' })
    expect(world.submitReview).not.toHaveBeenCalled()
  })

  it('names every unknown change once', async () => {
    const r = await invoke(world.handlers, CH.reviewSubmit, { ...input, approve: ['x/y!9', 'x/y!8'], ready: ['x/y!9'] })
    expect(r).toEqual({ ok: false, error: 'Not a change request of this review: x/y!9, x/y!8.' })
  })

  it('refuses a list of more than 100 changes', async () => {
    await expect(invoke(world.handlers, CH.reviewSubmit, { ...input, approve: Array.from({ length: 101 }, () => 'a/b!1') })).rejects.toThrow()
  })
})

describe('the watch', () => {
  it('starts it with the heads, and sends its events to the window until the window is gone', async () => {
    let emit: (e: unknown) => void = () => undefined
    world.startWatch.mockImplementation(async (_root: string, _slug: string, _heads: object, on: (e: unknown) => void) => void (emit = on))
    const sent: unknown[] = []
    const gone = { value: false }
    const sender = { isDestroyed: () => gone.value, send: (_c: string, e: unknown) => sent.push(e) }

    await invoke(world.handlers, CH.watchStart, { slug: 'rev', heads: { 'a/b!1': sha('c') } }, pageEvent({ sender }))
    emit({ type: 'status' })
    gone.value = true
    emit({ type: 'late' })

    expect(world.startWatch).toHaveBeenCalledWith('/ws', 'rev', { 'a/b!1': sha('c') }, expect.any(Function))
    expect(sent).toEqual([{ slug: 'rev', event: { type: 'status' } }])
  })

  it('does not start when the review cannot be read', async () => {
    world.mrs = { ok: false }
    await invoke(world.handlers, CH.watchStart, { slug: 'rev', heads: {} }, pageEvent({ sender: {} }))
    expect(world.startWatch).not.toHaveBeenCalled()
  })

  it('stops it', async () => {
    await invoke(world.handlers, CH.watchStop, 'rev')
    expect(world.stopWatch).toHaveBeenCalledWith('rev')
  })
})
