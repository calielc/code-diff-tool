import { afterEach, describe, expect, it, vi } from 'vitest'
import { mapMr, readMr } from '../src/main/clients/gitlab'
import { mapPull, readPull } from '../src/main/clients/github'
import { recheckConflicts } from '../src/main/clients/recheck'
import type { FakeForge } from './fakes/fake-forge'
import { stopFakeForge, useFakeForge } from './fakes/use-fake-forge'

const gitlab = { provider: 'gitlab', host: 'gitlab.com', project: 'g/r', iid: 7 } as const
const github = { provider: 'github', host: 'github.com', project: 'g/r', iid: 7 } as const

describe('merge conflicts of a GitLab merge request', () => {
  const of = (mr: Record<string, unknown>): boolean | null => mapMr(gitlab, { state: 'opened', ...mr }, {}).conflicts

  it('reads has_conflicts', () => {
    expect(of({ has_conflicts: true, merge_status: 'cannot_be_merged' })).toBe(true)
    expect(of({ has_conflicts: false, merge_status: 'can_be_merged' })).toBe(false)
  })
  it('is unknown while GitLab still checks', () => {
    for (const status of ['unchecked', 'checking', 'cannot_be_merged_recheck']) expect(of({ has_conflicts: false, merge_status: status })).toBeNull()
  })
  it('is false for a merged or closed change', () => {
    for (const state of ['merged', 'closed']) expect(of({ state, has_conflicts: true })).toBe(false)
  })
})

describe('merge conflicts of a GitHub pull request', () => {
  const of = (pr: Record<string, unknown>): boolean | null => mapPull(github, { state: 'open', ...pr }, {}).conflicts

  it('takes mergeable false as a conflict, also on a draft', () => {
    expect(of({ mergeable: false, mergeable_state: 'dirty' })).toBe(true)
    expect(of({ draft: true, mergeable: false, mergeable_state: 'draft' })).toBe(true)
    expect(of({ mergeable: true, mergeable_state: 'blocked' })).toBe(false)
  })
  it('is unknown while mergeable is null, and false when the answer has no such field', () => {
    expect(of({ mergeable: null, mergeable_state: 'unknown' })).toBeNull()
    expect(of({})).toBe(false)
  })
  it('is false for a closed change', () => {
    expect(of({ state: 'closed', mergeable: false, mergeable_state: 'dirty' })).toBe(false)
  })
})

describe('the second read of an unknown answer', () => {
  it('waits, then takes the new answer', async () => {
    vi.useFakeTimers()
    const read = vi.fn(async () => true)
    const answer = recheckConflicts(read, 100)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    await expect(answer).resolves.toBe(true)
    vi.useRealTimers()
  })
  it('stays unknown when the read fails', async () => {
    await expect(recheckConflicts(() => Promise.reject(new Error('HTTP 500')), 0)).resolves.toBeNull()
  })
})

describe('a reader that meets an unknown answer', () => {
  let forge: FakeForge | undefined
  afterEach(async () => {
    await stopFakeForge(forge)
    forge = undefined
  })

  it('GitLab: reads the merge request again and keeps the second answer', async () => {
    const ep = 'projects/g%2Fr/merge_requests/7'
    forge = await useFakeForge({
      'GET user': { json: { username: 'me' } },
      [`GET ${ep}`]: [{ json: { state: 'opened', has_conflicts: false, merge_status: 'checking' } }, { json: { state: 'opened', has_conflicts: true } }],
      [`GET ${ep}/approvals`]: { json: {} },
      [`GET ${ep}/discussions`]: { json: [] },
      [`GET ${ep}/reviewers`]: { json: [] }
    })
    expect((await readMr(gitlab)).info.conflicts).toBe(true)
  })

  it('GitHub: reads the pull request again and keeps the second answer', async () => {
    const ep = 'repos/g/r/pulls/7'
    forge = await useFakeForge({
      'GET user': { json: { login: 'me' } },
      [`GET ${ep}`]: [{ json: { state: 'open', mergeable: null } }, { json: { state: 'open', mergeable: false } }],
      [`GET ${ep}/reviews`]: { json: [] },
      'POST graphql': {
        json: {
          data: {
            repository: {
              pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } }, comments: { nodes: [], pageInfo: { hasNextPage: false } } }
            }
          }
        }
      },
      'GET repos/g/r/commits//check-runs': { json: { check_runs: [] } }
    })
    expect((await readPull(github)).info.conflicts).toBe(true)
  })
})
