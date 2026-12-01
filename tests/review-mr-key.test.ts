import { describe, expect, it } from 'vitest'
import { reviewMrKey } from '../src/shared/review'
import { parseChangeUrl } from '../src/shared/provider'

describe('reviewMrKey', () => {
  it('gives the same key for a saved review change and for the url of a list row', () => {
    const ref = parseChangeUrl('https://GitLab.com/Group/Sub/repo/-/merge_requests/12')!
    expect(reviewMrKey({ host: ref.host, project: ref.project, iid: ref.iid })).toBe(reviewMrKey({ host: 'gitlab.com', project: 'group/sub/repo', iid: 12 }))
  })
  it('keeps two changes with the same number in different repos apart', () => {
    expect(reviewMrKey({ host: 'github.com', project: 'a/b', iid: 1 })).not.toBe(reviewMrKey({ host: 'github.com', project: 'a/c', iid: 1 }))
  })
})
