// The rules of the update check. They are pure: no network, no Electron.

/**
 * What the page shows. `available` means that the reader downloads it from the release page, `ready` means that the app has
 * downloaded and checked it, and that a restart installs it.
 */
export interface UpdateState {
  version: string
  /** The page of the release. */
  page: string
  status: 'available' | 'ready'
}

/** A release that holds the file the app needs. */
export interface UpdateRelease {
  version: string
  page: string
  /** The address of the file that matched, for example of `latest.yml`. */
  file: string
}

interface Version {
  core: [number, number, number]
  prerelease: boolean
}

function parseVersion(text: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+.*)?$/.exec(text.trim())
  return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], prerelease: m[4] !== undefined } : null
}

/** True when `candidate` is a newer version than `current`. A draft build such as 0.3.0-draft.2 is older than 0.3.0. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i]
  return !a.prerelease && b.prerelease
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/**
 * The newest release of a page of the releases API that is newer than `current` and holds a file that `wanted` accepts.
 * Most releases have no installers, so the newest release is often not the one to install.
 */
export function pickRelease(json: unknown, current: string, wanted: (name: string) => boolean): UpdateRelease | null {
  let best: UpdateRelease | null = null
  for (const r of Array.isArray(json) ? json : []) {
    if (!isObject(r) || r['draft'] === true || r['prerelease'] === true) continue
    const { tag_name: tag, html_url: page, assets } = r
    if (typeof tag !== 'string' || typeof page !== 'string' || !Array.isArray(assets)) continue
    if (!isNewer(tag, best?.version ?? current)) continue
    const asset = assets.find((a) => isObject(a) && typeof a['name'] === 'string' && a['state'] === 'uploaded' && wanted(a['name']))
    const file: unknown = asset?.['browser_download_url']
    if (typeof file === 'string') best = { version: tag.trim().replace(/^v/, ''), page, file }
  }
  return best
}

/** True when a page of the releases API can have a next page with a release that is newer than `current`. */
export function mayHaveMore(json: unknown, current: string, pageSize: number): boolean {
  return Array.isArray(json) && json.length >= pageSize && json.some((r) => isObject(r) && typeof r['tag_name'] === 'string' && isNewer(r['tag_name'], current))
}
