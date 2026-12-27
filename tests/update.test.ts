import { describe, expect, it, vi } from 'vitest'
import { isNewer, mayHaveMore, pickRelease } from '../src/shared/update'
import { UpdateService, type Installer, type UpdateOptions } from '../src/main/services/updates'

const FILES = 'https://github.com/calielc/code-diff-tool/releases/download/'
const release = (version: string, files: string[] = [], extra: object = {}): object => ({
  tag_name: `v${version}`,
  html_url: `https://github.com/calielc/code-diff-tool/releases/tag/v${version}`,
  draft: false,
  prerelease: false,
  assets: files.map((name) => ({ name, state: 'uploaded', browser_download_url: `${FILES}v${version}/${name}` })),
  ...extra
})
const isLatest = (name: string): boolean => name === 'latest.yml'

describe('isNewer', () => {
  it.each([
    ['1.0.0', '0.58.2', true],
    ['v0.10.0', '0.9.9', true],
    ['0.58.2', '0.58.2', false],
    ['0.58.1', '0.58.2', false],
    ['0.59.0', '0.59.0-draft.3', true],
    ['0.59.0-draft.3', '0.59.0', false],
    ['nightly', '0.1.0', false]
  ])('%s after %s is %s', (a, b, expected) => expect(isNewer(a, b)).toBe(expected))
})

describe('pickRelease', () => {
  it('passes over newer releases that have no installers', () => {
    const page = [release('1.0.2'), release('1.0.1'), release('1.0.0', ['latest.yml']), release('0.9.0', ['latest.yml'])]
    expect(pickRelease(page, '0.58.0', isLatest)).toMatchObject({ version: '1.0.0', file: `${FILES}v1.0.0/latest.yml` })
  })

  it('gives nothing when the only installers are not newer', () => {
    expect(pickRelease([release('1.0.1'), release('1.0.0', ['latest.yml'])], '1.0.0', isLatest)).toBeNull()
  })

  it('leaves out drafts, pre-releases, files that are still uploading and answers of the wrong shape', () => {
    const uploading = release('2.0.0', [], { assets: [{ name: 'latest.yml', state: 'starter', browser_download_url: 'x' }] })
    expect(
      pickRelease([release('3.0.0', ['latest.yml'], { draft: true }), release('3.0.0', ['latest.yml'], { prerelease: true }), uploading], '1.0.0', isLatest)
    ).toBeNull()
    expect(pickRelease({ message: 'rate limit' }, '1.0.0', isLatest)).toBeNull()
    expect(pickRelease([null, 4, {}], '1.0.0', isLatest)).toBeNull()
  })
})

it('mayHaveMore stops at a short page and at a page with only older releases', () => {
  expect(mayHaveMore([release('1.0.1'), release('1.0.0')], '0.9.0', 2)).toBe(true)
  expect(mayHaveMore([release('1.0.1')], '0.9.0', 2)).toBe(false)
  expect(mayHaveMore([release('0.8.0'), release('0.7.0')], '0.9.0', 2)).toBe(false)
})

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
function make(pages: (() => Response)[], installer: Installer | null = null, extra: Partial<UpdateOptions> = {}) {
  const fetchFn = vi.fn(async () => (pages.length > 1 ? pages.shift()! : pages[0])())
  const onChange = vi.fn()
  const service = new UpdateService({ current: '0.58.2', url: 'https://api', filePrefix: FILES, wanted: isLatest, installer, onChange, fetchFn, ...extra })
  return { service, onChange, fetchFn }
}
const fakeInstaller = () => ({ download: vi.fn(async (_folder: string): Promise<void> => undefined), install: vi.fn((): void => undefined) })

describe('UpdateService', () => {
  const major = (): Response => answer([release('1.0.1'), release('1.0.0', ['latest.yml'])])

  it('downloads an update from the folder of its release, once, and then installs it', async () => {
    const installer = fakeInstaller()
    const { service, onChange } = make([major], installer)
    service.install()
    expect(installer.install).not.toHaveBeenCalled()
    expect(await service.check()).toBe(true)
    expect(await service.check()).toBe(true)
    expect(installer.download).toHaveBeenCalledExactlyOnceWith(`${FILES}v1.0.0/`)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(service.state).toMatchObject({ version: '1.0.0', status: 'ready' })
    service.install()
    expect(installer.install).toHaveBeenCalledTimes(1)
  })

  it('only tells about it when the app cannot replace itself', async () => {
    const { service } = make([major])
    await service.check()
    expect(service.state).toMatchObject({ version: '1.0.0', status: 'available' })
  })

  it('offers the page when the download fails, and tries again', async () => {
    const installer = fakeInstaller()
    installer.download.mockRejectedValueOnce(new Error('offline'))
    const { service } = make([major], installer)
    expect(await service.check()).toBe(false)
    expect(service.state?.status).toBe('available')
    expect(await service.check()).toBe(true)
    expect(service.state?.status).toBe('ready')
  })

  it('reads the next page when a full page has no installers', async () => {
    const full = Array.from({ length: 100 }, (_, i) => release(`1.1.${200 - i}`))
    const { service, fetchFn } = make([() => answer(full), major])
    await service.check()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(service.state?.version).toBe('1.0.0')
  })

  it('refuses a file from another address', async () => {
    const { service } = make([major], null, { filePrefix: 'https://elsewhere/' })
    expect(await service.check()).toBe(true)
    expect(service.state).toBeNull()
  })

  it('stays quiet after a failed check, tries again soon, and then waits the normal time', async () => {
    vi.useFakeTimers()
    try {
      const { service, fetchFn, onChange } = make([() => answer({}, 403)], null, { delayMs: 10, retryMs: 100, intervalMs: 10_000 })
      service.start()
      await vi.advanceTimersByTimeAsync(10 + 3 * 100)
      expect(fetchFn).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(9_000)
      expect(fetchFn).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(fetchFn).toHaveBeenCalledTimes(5)
      service.stop()
      await vi.advanceTimersByTimeAsync(50_000)
      expect(fetchFn).toHaveBeenCalledTimes(5)
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
