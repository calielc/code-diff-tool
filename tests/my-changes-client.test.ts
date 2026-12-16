import { beforeEach, describe, expect, it, vi } from 'vitest'

// The forge is the boundary: the calls are answered by the test, and the mapping of the answers is the code under test.
const forge = vi.hoisted(() => ({
  api: vi.fn(),
  paged: vi.fn(),
  user: vi.fn()
}))
vi.mock('../src/main/clients/forge-api', () => ({
  forgeApi: (...a: unknown[]) => forge.api(...a),
  forgePaged: (...a: unknown[]) => forge.paged(...a),
  gitlabAt: (r: { host: string }) => ({ provider: 'gitlab', host: r.host }),
  githubAt: (r: { host: string }) => ({ provider: 'github', host: r.host })
}))
vi.mock('../src/main/clients/github', () => ({ currentUser: (...a: unknown[]) => forge.user(...a) }))

const { fetchMine } = await import('../src/main/clients/my-changes')

const NOW = Date.parse('2026-12-12T12:00:00Z')
const DAY = 86_400_000
const ago = (days: number): string => new Date(NOW - days * DAY).toISOString()

const glMr = (iid: number, o: Record<string, unknown> = {}): Record<string, unknown> => ({
  iid,
  title: `Change ${iid}`,
  state: 'opened',
  web_url: `https://gitlab.com/team/app/-/merge_requests/${iid}`,
  references: { full: `team/app!${iid}` },
  author: { username: 'ann', name: 'Ann A', avatar_url: 'https://a/ann.png' },
  reviewers: [{ username: 'bob', name: 'Bob B', avatar_url: null }],
  updated_at: ago(1),
  ...o
})
const ghPr = (n: number, o: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: n,
  title: `PR ${n}`,
  state: 'open',
  html_url: `https://github.com/acme/web/pull/${n}`,
  repository_url: 'https://api.github.com/repos/acme/web',
  user: { login: 'cat', avatar_url: 'https://a/cat.png' },
  updated_at: ago(1),
  ...o
})

beforeEach(() => {
  forge.api.mockReset().mockResolvedValue({ id: 7, username: 'me' })
  forge.paged.mockReset().mockResolvedValue([])
  forge.user.mockReset().mockResolvedValue('me')
})

describe('GitLab', () => {
  it('reads the changes assigned to the user and the ones that name the user as reviewer', async () => {
    // Arrange
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: Record<string, unknown>) =>
      fields['scope'] === 'assigned_to_me' ? [glMr(1)] : fields['reviewer_id'] ? [glMr(2)] : []
    )

    // Act
    const r = await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'open')

    // Assert
    expect(r.errors).toEqual([])
    expect(r.hasAccess).toBe(true)
    expect(r.viewers).toEqual({ 'gitlab.com': 'me' })
    expect(r.items.map((i) => [i.iid, i.roles])).toEqual([
      [1, ['assigned']],
      [2, ['reviewer']]
    ])
    expect(r.items[0]).toMatchObject({
      provider: 'gitlab',
      host: 'gitlab.com',
      project: 'team/app',
      title: 'Change 1',
      author: 'ann',
      state: 'opened',
      reviewers: ['bob'],
      approvedBy: null,
      people: { ann: { name: 'Ann A', avatarUrl: 'https://a/ann.png' }, bob: { name: 'Bob B', avatarUrl: null } }
    })
  })

  it('lists a change the user created only when nobody is assigned to it', async () => {
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: Record<string, unknown>) =>
      fields['scope'] === 'created_by_me' ? [glMr(5), glMr(6, { assignees: [] }), glMr(7, { assignees: [{ username: 'dan' }] })] : []
    )
    const r = await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'open')
    expect(r.items.map((i) => [i.iid, i.roles])).toEqual([
      [5, ['assigned']],
      [6, ['assigned']]
    ])
  })

  it('asks the reviewer list with the id of the user', async () => {
    await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'open')
    const fields = forge.paged.mock.calls.map((c) => c[2] as Record<string, unknown>)
    expect(fields).toEqual([
      { scope: 'assigned_to_me', state: 'opened' },
      { scope: 'created_by_me', state: 'opened' },
      { scope: 'all', reviewer_id: 7, state: 'opened' }
    ])
  })

  it.each([
    ['open', 3],
    ['closed', 3],
    ['all', 6]
  ] as const)('makes the calls of the %s scope', async (scope, calls) => {
    await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, scope)
    expect(forge.paged).toHaveBeenCalledTimes(calls)
  })

  it('asks the closed part only for the last 30 days', async () => {
    await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'closed')
    expect(forge.paged.mock.calls[0]?.[2]).toMatchObject({ state: 'all', updated_after: new Date(NOW - 30 * DAY).toISOString() })
  })

  it('maps the state of a change, and takes the open ones of the all call only once', async () => {
    // Arrange
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: Record<string, unknown>) =>
      fields['state'] === 'opened'
        ? [glMr(1), glMr(2, { draft: true }), glMr(5, { work_in_progress: true })]
        : [glMr(1), glMr(2, { draft: true }), glMr(3, { state: 'merged' }), glMr(4, { state: 'locked' })]
    )

    // Act
    const r = await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'all')

    // Assert
    expect(Object.fromEntries(r.items.map((i) => [i.iid, i.state]))).toEqual({ 1: 'opened', 2: 'draft', 3: 'merged', 4: 'closed', 5: 'draft' })
    expect(r.items.filter((i) => i.iid === 1)).toHaveLength(1)
  })

  it('finds the project in the url when the reference is missing', async () => {
    forge.paged.mockResolvedValue([glMr(9, { references: undefined, web_url: 'https://gitlab.com/group/sub/app/-/merge_requests/9' })])
    const r = await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'open')
    expect(r.items[0]?.project).toBe('group/sub/app')
  })
})

describe('GitHub', () => {
  it('searches the four ways the user is involved, in open and closed', async () => {
    await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'all')
    const queries = forge.paged.mock.calls.map((c) => (c[2] as { q: string }).q)
    expect(queries).toEqual([
      'is:pr assignee:@me is:open',
      'is:pr assignee:@me is:closed updated:>=2026-11-12',
      'is:pr author:@me is:open',
      'is:pr author:@me is:closed updated:>=2026-11-12',
      'is:pr review-requested:@me is:open',
      'is:pr review-requested:@me is:closed updated:>=2026-11-12',
      'is:pr reviewed-by:@me is:open',
      'is:pr reviewed-by:@me is:closed updated:>=2026-11-12'
    ])
  })

  it('maps a pull request, with its repository and its author', async () => {
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: { q: string }) => (fields.q.includes('assignee') ? [ghPr(1)] : []))
    const r = await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'open')
    expect(r.viewers).toEqual({ 'github.com': 'me' })
    expect(r.items).toEqual([
      expect.objectContaining({
        provider: 'github',
        project: 'acme/web',
        iid: 1,
        url: 'https://github.com/acme/web/pull/1',
        author: 'cat',
        state: 'opened',
        roles: ['assigned'],
        reviewers: [],
        people: { cat: { name: 'cat', avatarUrl: 'https://a/cat.png' } }
      })
    ])
  })

  it('lists a pull request the user created only when nobody is assigned to it', async () => {
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: { q: string }) =>
      fields.q.includes('author:@me') ? [ghPr(5, { assignees: [] }), ghPr(6, { assignees: [{ login: 'dan' }] })] : []
    )
    const r = await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'open')
    expect(r.items.map((i) => [i.iid, i.roles])).toEqual([[5, ['assigned']]])
  })

  it('maps merged, closed and draft, and joins the roles of a change that two searches find', async () => {
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: { q: string }) => {
      if (fields.q.includes('assignee')) return [ghPr(1), ghPr(2, { state: 'closed', pull_request: { merged_at: ago(2) } })]
      if (fields.q.includes('review-requested')) return [ghPr(1), ghPr(3, { draft: true })]
      return [ghPr(4, { state: 'closed' })]
    })
    const r = await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'all')
    expect(Object.fromEntries(r.items.map((i) => [i.iid, i.state]))).toEqual({ 1: 'opened', 2: 'merged', 3: 'draft', 4: 'closed' })
    expect(r.items.find((i) => i.iid === 1)?.roles).toEqual(['assigned', 'reviewer'])
  })

  it('reads the items out of a search answer, and nothing when the answer has none', async () => {
    await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'open')
    const pick = forge.paged.mock.calls[0]?.[3] as (page: unknown) => unknown[]
    expect(pick({ items: [1, 2] })).toEqual([1, 2])
    expect(pick({ items: 'no' })).toEqual([])
    expect(pick(null)).toEqual([])
  })
})

describe('fetchMine', () => {
  it('leaves out a merged or closed change that is older than 30 days, and keeps an open one of any age', async () => {
    forge.paged.mockResolvedValue([
      glMr(1, { updated_at: ago(40) }),
      glMr(2, { state: 'merged', updated_at: ago(40) }),
      glMr(3, { state: 'merged', updated_at: ago(5) })
    ])
    const r = await fetchMine([{ provider: 'gitlab', host: 'gitlab.com' }], NOW, 'open')
    expect(r.items.map((i) => i.iid).sort()).toEqual([1, 3])
  })

  it('gives one error line for a host that fails, and the other host still answers', async () => {
    forge.api.mockRejectedValueOnce(new Error('401 Unauthorized'))
    forge.paged.mockImplementation(async (_t: unknown, _e: string, fields: { q?: string }) => (fields.q ? [ghPr(1)] : []))
    const r = await fetchMine(
      [
        { provider: 'gitlab', host: 'gitlab.com' },
        { provider: 'github', host: 'github.com' }
      ],
      NOW,
      'open'
    )
    expect(r.errors).toEqual([{ host: 'gitlab.com', error: '401 Unauthorized' }])
    expect(r.items.map((i) => i.iid)).toEqual([1])
    expect(r.viewers).toEqual({ 'github.com': 'me' })
  })

  it('names a failure that is not an Error by its text', async () => {
    forge.user.mockRejectedValue('plain text')
    const r = await fetchMine([{ provider: 'github', host: 'github.com' }], NOW, 'open')
    expect(r.errors).toEqual([{ host: 'github.com', error: 'plain text' }])
  })

  it('says it has no access when it is given none', async () => {
    expect(await fetchMine([], NOW)).toEqual({ items: [], errors: [], viewers: {}, hasAccess: false })
  })
})
