import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listReviews, reviewDir } from '../src/main/services/reviews'
import { changeUrl } from '../src/shared/provider'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codediff-links-'))
  mkdirSync(reviewDir(root, 'PROJ-1'), { recursive: true })
  writeFileSync(
    join(reviewDir(root, 'PROJ-1'), 'review.json'),
    JSON.stringify({
      id: 'PROJ-1',
      mrs: [
        { provider: 'local', host: 'local', projectPath: '/work/api', iid: 1, branch: 'feat/x' },
        { provider: 'gitlab', host: 'gitlab.com', projectPath: 'team/api', iid: 104 },
        { provider: 'github', host: 'github.com', projectPath: 'acme/docs', iid: 87 }
      ],
      skipped: [],
      issues: ['PROJ-1', 'spec-note.md']
    })
  )
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('changeUrl', () => {
  it('builds the address of a GitLab and a GitHub change, and none for a local change', () => {
    expect(changeUrl({ provider: 'gitlab', host: 'gitlab.com', project: 'team/api', iid: 104 })).toBe('https://gitlab.com/team/api/-/merge_requests/104')
    expect(changeUrl({ provider: 'github', host: 'github.com', project: 'acme/docs', iid: 87 })).toBe('https://github.com/acme/docs/pull/87')
    expect(changeUrl({ provider: 'local', host: 'local', project: '/work/api', iid: 1 })).toBeNull()
  })
})

describe('the links of a review in the list', () => {
  it('lists the remote changes first, then the local ones, with the number of a local change', async () => {
    // Act
    const [review] = await listReviews(root, [], null)

    // Assert
    expect(review.changeLinks.map((c) => c.label)).toEqual(['team/api!104', 'acme/docs#87', 'feat/x'])
    expect(review.changeLinks[0].url).toBe('https://gitlab.com/team/api/-/merge_requests/104')
    expect(review.changeLinks[1].url).toBe('https://github.com/acme/docs/pull/87')
    expect(review.changeLinks[2]).toMatchObject({ url: null, localIid: 1, tip: '/work/api' })
  })

  it('links a Jira key to the saved site, leaves it without an address when no site is saved, and never links a spec file', async () => {
    // Act
    const [withSite] = await listReviews(root, [], 'example.atlassian.net')
    const [without] = await listReviews(root, [], null)

    // Assert
    expect(withSite.issueLinks).toEqual([
      { key: 'PROJ-1', url: 'https://example.atlassian.net/browse/PROJ-1', file: false },
      { key: 'spec-note.md', url: null, file: true }
    ])
    expect(without.issueLinks[0]).toEqual({ key: 'PROJ-1', url: null, file: false })
  })
})
