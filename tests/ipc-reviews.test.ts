import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/channels'
import { allowApp, invoke, pageEvent, type Handlers } from './fakes/ipc'

const world = vi.hoisted(() => ({
  handlers: new Map() as Handlers,
  state: { workspaceRoot: '/ws', recentReviews: [] as { slug: string; openedAt: string }[], lastReview: undefined as string | undefined },
  writeState: vi.fn(),
  listReviews: vi.fn(),
  reviewStatus: vi.fn(),
  startBuild: vi.fn(),
  cancelBuild: vi.fn(),
  isBuilding: vi.fn(),
  readComments: vi.fn(),
  removeComment: vi.fn(),
  addSpecFiles: vi.fn(),
  reviewMrs: vi.fn(),
  addToReview: vi.fn(),
  checkDeletable: vi.fn(),
  checkReview: vi.fn(),
  createReview: vi.fn(),
  pendingCommentCount: vi.fn(),
  readReviewFile: vi.fn(),
  renameReview: vi.fn(),
  dropUiPrefs: vi.fn(),
  takePick: vi.fn(),
  showItemInFolder: vi.fn(),
  trashItem: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (e: unknown, r: unknown) => unknown) => world.handlers.set(c, fn) },
  shell: { showItemInFolder: (p: string) => world.showItemInFolder(p), trashItem: (p: string) => world.trashItem(p) }
}))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => world.state, writeAppState: (p: object) => world.writeState(p) }))
vi.mock('../src/main/services/review-status', () => ({ reviewStatus: (...a: unknown[]) => world.reviewStatus(...a) }))
vi.mock('../src/main/services/build', () => ({
  startBuild: (...a: unknown[]) => world.startBuild(...a),
  cancelBuild: (...a: unknown[]) => world.cancelBuild(...a),
  isBuilding: (...a: unknown[]) => world.isBuilding(...a)
}))
vi.mock('../src/main/services/comments', () => ({
  readComments: (...a: unknown[]) => world.readComments(...a),
  removeComment: (...a: unknown[]) => world.removeComment(...a)
}))
vi.mock('../src/main/services/issues', () => ({ addSpecFiles: (...a: unknown[]) => world.addSpecFiles(...a), jiraSiteOf: () => 'acme.atlassian.net' }))
vi.mock('../src/main/services/review-context', () => ({ reviewMrs: (...a: unknown[]) => world.reviewMrs(...a) }))
vi.mock('../src/main/services/reviews', () => ({
  addToReview: (...a: unknown[]) => world.addToReview(...a),
  checkDeletable: (...a: unknown[]) => world.checkDeletable(...a),
  checkReview: (...a: unknown[]) => world.checkReview(...a),
  createReview: (...a: unknown[]) => world.createReview(...a),
  listReviews: (...a: unknown[]) => world.listReviews(...a),
  pendingCommentCount: (...a: unknown[]) => world.pendingCommentCount(...a),
  readReviewFile: (...a: unknown[]) => world.readReviewFile(...a),
  renameReview: (...a: unknown[]) => world.renameReview(...a)
}))
vi.mock('../src/main/services/ui-prefs', () => ({ dropUiPrefs: (...a: unknown[]) => world.dropUiPrefs(...a) }))
vi.mock('../src/main/ipc/issues', () => ({ takePick: (...a: unknown[]) => world.takePick(...a) }))

const { registerReviewHandlers } = await import('../src/main/ipc/reviews')

const form = { urls: 'https://github.com/a/b/pull/1', issues: 'PROJ-1', slug: 'rev' }
const NO_ROOT = { ok: false, error: 'No workspace root is set. Open Prerequisites.' }

beforeEach(() => {
  world.handlers.clear()
  world.state = { workspaceRoot: '/ws', recentReviews: [], lastReview: undefined }
  for (const fn of Object.values(world)) if (typeof fn === 'function' && 'mockReset' in fn) (fn as ReturnType<typeof vi.fn>).mockReset()
  world.writeState.mockResolvedValue(undefined)
  world.listReviews.mockResolvedValue([])
  world.checkReview.mockResolvedValue({ ok: true, value: {} })
  world.createReview.mockResolvedValue({ ok: true, value: { slug: 'rev' } })
  world.addToReview.mockResolvedValue({ ok: true, value: {} })
  world.renameReview.mockResolvedValue({ ok: true, value: { id: 'new' } })
  world.reviewMrs.mockResolvedValue({ ok: false })
  world.readComments.mockResolvedValue({})
  world.takePick.mockReturnValue([])
  world.checkDeletable.mockResolvedValue({ ok: true, value: '/ws/.code-diff/reviews/rev' })
  world.pendingCommentCount.mockResolvedValue(2)
  world.trashItem.mockResolvedValue(undefined)
  allowApp()
  registerReviewHandlers()
})

describe('reviews:list', () => {
  it('lists the reviews of the saved root with the recent ones and the Jira site', async () => {
    world.state.recentReviews = [{ slug: 'a', openedAt: 't' }]
    world.listReviews.mockResolvedValue([{ slug: 'a' }])
    expect(await invoke(world.handlers, CH.reviewsList)).toEqual([{ slug: 'a' }])
    expect(world.listReviews).toHaveBeenCalledWith('/ws', [{ slug: 'a', openedAt: 't' }], 'acme.atlassian.net')
  })

  it('is empty when no root is saved', async () => {
    world.state.workspaceRoot = ''
    expect(await invoke(world.handlers, CH.reviewsList)).toEqual([])
    expect(world.listReviews).not.toHaveBeenCalled()
  })
})

describe('reviews:revealLocal', () => {
  const local = { provider: 'local', iid: 3, projectPath: '/code/app' }

  it('shows the folder that review.json names, and never one that the page sends', async () => {
    world.readReviewFile.mockResolvedValue({ ok: true, value: { mrs: [{ provider: 'github', iid: 3 }, local] } })
    expect(await invoke(world.handlers, CH.reviewsRevealLocal, { slug: 'rev', iid: 3 })).toEqual({ ok: true, value: true })
    expect(world.showItemInFolder).toHaveBeenCalledWith('/code/app')
  })

  it('says so when the review has no such local change, or cannot be read', async () => {
    world.readReviewFile.mockResolvedValue({ ok: true, value: { mrs: [local] } })
    expect(await invoke(world.handlers, CH.reviewsRevealLocal, { slug: 'rev', iid: 9 })).toEqual({ ok: false, error: 'This review has no such local change.' })
    world.readReviewFile.mockResolvedValue({ ok: false, error: 'gone' })
    expect(await invoke(world.handlers, CH.reviewsRevealLocal, { slug: 'rev', iid: 3 })).toMatchObject({ ok: false })
    expect(world.showItemInFolder).not.toHaveBeenCalled()
  })

  it('says so when no folder is set, and refuses a bad slug or number', async () => {
    world.state.workspaceRoot = ''
    expect(await invoke(world.handlers, CH.reviewsRevealLocal, { slug: 'rev', iid: 3 })).toEqual({ ok: false, error: 'No workspace folder is set.' })
    await expect(invoke(world.handlers, CH.reviewsRevealLocal, { slug: '../x', iid: 3 })).rejects.toThrow()
    await expect(invoke(world.handlers, CH.reviewsRevealLocal, { slug: 'rev', iid: 0 })).rejects.toThrow()
  })
})

describe('reviews:status', () => {
  it('reads the status of a review, and passes force only when it is true', async () => {
    world.reviewStatus.mockResolvedValue({ total: 1 })
    expect(await invoke(world.handlers, CH.reviewsStatus, { slug: 'rev', force: true })).toEqual({ total: 1 })
    await invoke(world.handlers, CH.reviewsStatus, { slug: 'rev' })
    expect(world.reviewStatus.mock.calls).toEqual([
      ['/ws', 'rev', true],
      ['/ws', 'rev', false]
    ])
  })

  it('is null with no root, and when a test turns it off under the test flag only', async () => {
    world.reviewStatus.mockResolvedValue({ total: 1 })
    vi.stubEnv('CODEDIFF_NO_REVIEW_STATUS', '1')
    expect(await invoke(world.handlers, CH.reviewsStatus, { slug: 'rev' })).toEqual({ total: 1 }) // the switch is ignored without CODEDIFF_TEST
    vi.stubEnv('CODEDIFF_TEST', '1')
    expect(await invoke(world.handlers, CH.reviewsStatus, { slug: 'rev' })).toBeNull()
    vi.unstubAllEnvs()
    world.state.workspaceRoot = ''
    expect(await invoke(world.handlers, CH.reviewsStatus, { slug: 'rev' })).toBeNull()
  })
})

describe('check and add to review', () => {
  it('check and add use the saved root', async () => {
    await invoke(world.handlers, CH.reviewsCheck, form)
    await invoke(world.handlers, CH.reviewsAddTo, form)
    expect(world.checkReview).toHaveBeenCalledWith('/ws', form)
    expect(world.addToReview).toHaveBeenCalledWith('/ws', form)
  })

  it('give an error when no root is saved', async () => {
    world.state.workspaceRoot = ''
    expect(await invoke(world.handlers, CH.reviewsCheck, form)).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.reviewsAddTo, form)).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.reviewsRename, { slug: 'rev', id: 'x' })).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.reviewsBuild, 'rev', pageEvent({ sender: {} }))).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.reviewsDeleteInfo, 'rev')).toEqual(NO_ROOT)
    expect(await invoke(world.handlers, CH.reviewsDelete, 'rev')).toEqual(NO_ROOT)
  })

  it.each([
    ['urls that are too long', { ...form, urls: 'x'.repeat(50_001) }],
    ['issues that are too long', { ...form, issues: 'x'.repeat(20_001) }],
    ['a slug that is too long', { ...form, slug: 'x'.repeat(201) }],
    ['a title that is too long', { ...form, title: 'x'.repeat(201) }]
  ])('refuse %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.reviewsCheck, arg)).rejects.toThrow()
    expect(world.checkReview).not.toHaveBeenCalled()
  })
})

describe('reviews:create', () => {
  const create = { ...form, id: 'PROJ-1', overwrite: false }

  it('creates the review and gives its slug with no problems', async () => {
    expect(await invoke(world.handlers, CH.reviewsCreate, create)).toEqual({ ok: true, value: { slug: 'rev', problems: {} } })
    expect(world.createReview).toHaveBeenCalledWith('/ws', create)
    expect(world.addSpecFiles).not.toHaveBeenCalled()
  })

  it('gives the error of the creation as it is', async () => {
    world.createReview.mockResolvedValue({ ok: false, error: 'A review with the ID PROJ-1 already exists.' })
    expect(await invoke(world.handlers, CH.reviewsCreate, create)).toEqual({ ok: false, error: 'A review with the ID PROJ-1 already exists.' })
  })

  it('adds the spec files that were picked in the form, and reports the ones that were refused', async () => {
    world.takePick.mockReturnValue(['/specs/a.md'])
    world.addSpecFiles.mockResolvedValue({ ok: true, value: { problems: { 'a.md': 'too big' } } })
    expect(await invoke(world.handlers, CH.reviewsCreate, { ...create, pick: crypto.randomUUID() })).toEqual({
      ok: true,
      value: { slug: 'rev', problems: { 'a.md': 'too big' } }
    })
    expect(world.addSpecFiles).toHaveBeenCalledWith('/ws', 'rev', ['/specs/a.md'])
  })

  it('keeps the review and reports the error when the spec files cannot be added at all', async () => {
    world.takePick.mockReturnValue(['/specs/a.md'])
    world.addSpecFiles.mockResolvedValue({ ok: false, error: 'disk full' })
    expect(await invoke(world.handlers, CH.reviewsCreate, { ...create, pick: crypto.randomUUID() })).toEqual({
      ok: true,
      value: { slug: 'rev', problems: { files: 'disk full' } }
    })
  })

  it('gives an error with no root, and does not create', async () => {
    world.state.workspaceRoot = ''
    expect(await invoke(world.handlers, CH.reviewsCreate, create)).toEqual(NO_ROOT)
    expect(world.createReview).not.toHaveBeenCalled()
  })

  it('removes the drafts of a change that an edit takes out of the review, and keeps the others', async () => {
    // Arrange
    world.reviewMrs
      .mockResolvedValueOnce({
        ok: true,
        value: new Map([
          ['a/b!1', {}],
          ['a/b!2', {}]
        ])
      })
      .mockResolvedValueOnce({ ok: true, value: new Map([['a/b!1', {}]]) })
    world.readComments.mockResolvedValue({ d1: { id: 'd1', mr: 'a/b!1' }, d2: { id: 'd2', mr: 'a/b!2' } })

    // Act
    await invoke(world.handlers, CH.reviewsCreate, { ...create, edit: true })

    // Assert
    expect(world.removeComment.mock.calls).toEqual([['/ws', 'rev', 'd2']])
  })

  it('removes the drafts of every change when the edited review cannot be read afterwards', async () => {
    world.reviewMrs.mockResolvedValueOnce({ ok: true, value: new Map([['a/b!1', {}]]) }).mockResolvedValueOnce({ ok: false })
    world.readComments.mockResolvedValue({ d1: { id: 'd1', mr: 'a/b!1' } })
    await invoke(world.handlers, CH.reviewsCreate, { ...create, edit: true })
    expect(world.removeComment).toHaveBeenCalledWith('/ws', 'rev', 'd1')
  })

  it('does not read the review before a new review, or when the edit finds no earlier one', async () => {
    await invoke(world.handlers, CH.reviewsCreate, create)
    expect(world.reviewMrs).not.toHaveBeenCalled()
    await invoke(world.handlers, CH.reviewsCreate, { ...create, edit: true }) // reviewMrs gives ok:false
    expect(world.reviewMrs).toHaveBeenCalledTimes(1)
    expect(world.removeComment).not.toHaveBeenCalled()
  })

  it('does not remove the drafts when the creation fails', async () => {
    world.reviewMrs.mockResolvedValue({ ok: true, value: new Map([['a/b!1', {}]]) })
    world.createReview.mockResolvedValue({ ok: false, error: 'no' })
    await invoke(world.handlers, CH.reviewsCreate, { ...create, edit: true })
    expect(world.removeComment).not.toHaveBeenCalled()
  })

  it.each([
    ['a pick that is not a uuid', { ...create, pick: 'p1' }],
    ['a title that is too long', { ...create, title: 'x'.repeat(201) }],
    ['more than 100 files to drop', { ...create, dropFiles: Array.from({ length: 101 }, () => 'f') }],
    ['no overwrite flag', { ...form, id: 'x' }]
  ])('refuses %s', async (_name, arg) => {
    await expect(invoke(world.handlers, CH.reviewsCreate, arg)).rejects.toThrow()
    expect(world.createReview).not.toHaveBeenCalled()
  })
})

describe('reviews:open', () => {
  it('puts the review first in the recent list, once, and remembers it as the last review', async () => {
    world.state.recentReviews = [
      { slug: 'old', openedAt: 'a' },
      { slug: 'rev', openedAt: 'b' }
    ]
    await invoke(world.handlers, CH.reviewsOpen, 'rev')
    const saved = world.writeState.mock.calls[0]?.[0] as { recentReviews: { slug: string }[]; lastReview: string }
    expect(saved.recentReviews.map((r) => r.slug)).toEqual(['rev', 'old'])
    expect(saved.lastReview).toBe('rev')
  })

  it('keeps at most 50 recent reviews', async () => {
    world.state.recentReviews = Array.from({ length: 60 }, (_, i) => ({ slug: `r${i}`, openedAt: 't' }))
    await invoke(world.handlers, CH.reviewsOpen, 'new')
    expect((world.writeState.mock.calls[0]?.[0] as { recentReviews: unknown[] }).recentReviews).toHaveLength(50)
  })

  it('refuses a slug with a slash', async () => {
    await expect(invoke(world.handlers, CH.reviewsOpen, '../x')).rejects.toThrow()
  })
})

describe('build, cancel and rename', () => {
  it('builds the review, and sends the progress to the window until it is gone', async () => {
    let progress: (p: unknown) => void = () => undefined
    world.startBuild.mockImplementation(async (_root: string, _slug: string, on: (p: unknown) => void) => {
      progress = on
      return { ok: true }
    })
    const sent: unknown[] = []
    const gone = { value: false }
    const sender = { isDestroyed: () => gone.value, send: (_c: string, p: unknown) => sent.push(p) }

    await invoke(world.handlers, CH.reviewsBuild, 'rev', pageEvent({ sender }))
    progress({ stage: 'reading' })
    gone.value = true
    progress({ stage: 'late' })

    expect(world.startBuild).toHaveBeenCalledWith('/ws', 'rev', expect.any(Function))
    expect(sent).toEqual([{ stage: 'reading' }])
  })

  it('cancels a build', async () => {
    await invoke(world.handlers, CH.reviewsCancelBuild, 'rev')
    expect(world.cancelBuild).toHaveBeenCalledWith('rev')
  })

  it('renames a review, with the ID trimmed and not empty or too long', async () => {
    await invoke(world.handlers, CH.reviewsRename, { slug: 'rev', id: '  PROJ-2  ' })
    expect(world.renameReview).toHaveBeenCalledWith('/ws', 'rev', 'PROJ-2')
    await expect(invoke(world.handlers, CH.reviewsRename, { slug: 'rev', id: '   ' })).rejects.toThrow()
    await expect(invoke(world.handlers, CH.reviewsRename, { slug: 'rev', id: 'x'.repeat(51) })).rejects.toThrow()
  })
})

describe('deleting a review', () => {
  it('says where the folder is and how many drafts would go', async () => {
    expect(await invoke(world.handlers, CH.reviewsDeleteInfo, 'rev')).toEqual({ ok: true, value: { path: '/ws/.code-diff/reviews/rev', pending: 2 } })
    // The check is told how to ask whether the review is building
    const [root, slug, isBuilding] = world.checkDeletable.mock.calls[0] as [string, string, (s: string) => boolean]
    expect([root, slug]).toEqual(['/ws', 'rev'])
    isBuilding('rev')
    expect(world.isBuilding).toHaveBeenCalledWith('rev')
  })

  it('gives the reason when the review cannot be deleted', async () => {
    world.checkDeletable.mockResolvedValue({ ok: false, error: 'It is building.' })
    expect(await invoke(world.handlers, CH.reviewsDeleteInfo, 'rev')).toEqual({ ok: false, error: 'It is building.' })
    expect(await invoke(world.handlers, CH.reviewsDelete, 'rev')).toEqual({ ok: false, error: 'It is building.' })
    expect(world.trashItem).not.toHaveBeenCalled()
  })

  it('moves the folder to the trash, and forgets the review everywhere', async () => {
    world.state.recentReviews = [
      { slug: 'rev', openedAt: 'a' },
      { slug: 'keep', openedAt: 'b' }
    ]
    world.state.lastReview = 'rev'

    expect(await invoke(world.handlers, CH.reviewsDelete, 'rev')).toEqual({ ok: true, value: true })

    expect(world.trashItem).toHaveBeenCalledWith('/ws/.code-diff/reviews/rev')
    expect(world.writeState).toHaveBeenCalledWith({ recentReviews: [{ slug: 'keep', openedAt: 'b' }], lastReview: undefined })
    expect(world.dropUiPrefs).toHaveBeenCalledWith('review:rev')
  })

  it('keeps the last review when it is another one', async () => {
    world.state.lastReview = 'other'
    await invoke(world.handlers, CH.reviewsDelete, 'rev')
    expect(world.writeState).toHaveBeenCalledWith({ recentReviews: [], lastReview: 'other' })
  })

  it('deletes nothing and changes no setting when the trash fails', async () => {
    world.trashItem.mockRejectedValue(new Error('no trash'))
    expect(await invoke(world.handlers, CH.reviewsDelete, 'rev')).toEqual({
      ok: false,
      error: 'Could not move the folder to the trash: no trash. Nothing was deleted.'
    })
    expect(world.writeState).not.toHaveBeenCalled()
    expect(world.dropUiPrefs).not.toHaveBeenCalled()
  })
})
