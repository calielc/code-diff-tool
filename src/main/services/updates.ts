import { mayHaveMore, pickRelease, type UpdateRelease, type UpdateState } from '@shared/update'

/** The part of the app that replaces itself. Only an installed Windows app has one (see `ipc/updates.ts`). */
export interface Installer {
  /** Downloads the update that `folder` describes and checks it against its hash. */
  download(folder: string): Promise<void>
  /** Closes the app, installs the update and starts the app again. */
  install(): void
}

export interface UpdateOptions {
  current: string
  /** The releases of the repository in the GitHub API. */
  url: string
  /** The addresses of the files of a release must start with this text. */
  filePrefix: string
  /** The file that a release must have. */
  wanted: (name: string) => boolean
  installer: Installer | null
  onChange: (state: UpdateState) => void
  delayMs?: number
  intervalMs?: number
  retryMs?: number
  fetchFn?: typeof fetch
}

const PAGE_SIZE = 100
/** A release with installers can be many releases back, because every merge makes a release. */
const MAX_PAGES = 10
/** After this many failed checks in a row, the next check waits the normal time. */
const MAX_QUICK_RETRIES = 3

/** Looks for a newer release with installers now and then. A failure never disturbs the reader. */
export class UpdateService {
  state: UpdateState | null = null
  private timer: NodeJS.Timeout | undefined
  private failures = 0
  private stopped = false

  constructor(private readonly options: UpdateOptions) {}

  private async find(): Promise<UpdateRelease | null> {
    const { url, current, wanted, filePrefix, fetchFn = fetch } = this.options
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await fetchFn(`${url}?per_page=${PAGE_SIZE}&page=${page}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'code-diff-tool-update-check' },
        signal: AbortSignal.timeout(15_000)
      })
      if (!res.ok) throw new Error(`The answer was ${res.status}.`)
      const json: unknown = await res.json()
      const found = pickRelease(json, current, wanted)
      if (found) return found.file.startsWith(filePrefix) && found.page.startsWith('https://') ? found : null
      if (!mayHaveMore(json, current, PAGE_SIZE)) return null
    }
    return null
  }

  private set(state: UpdateState): void {
    const old = this.state
    if (old && old.version === state.version && old.status === state.status) return
    this.state = state
    this.options.onChange(state)
  }

  /** One check. False means that it failed and is worth another try soon. */
  async check(): Promise<boolean> {
    let found: UpdateRelease | null
    try {
      found = await this.find()
    } catch {
      return false
    }
    if (!found) return true
    const { version, page, file } = found
    if (this.state?.version === version && this.state.status === 'ready') return true
    const { installer } = this.options
    if (!installer) {
      this.set({ version, page, status: 'available' })
      return true
    }
    try {
      await installer.download(file.slice(0, file.lastIndexOf('/') + 1))
    } catch {
      // The reader can still download it by hand, and the next check tries again.
      this.set({ version, page, status: 'available' })
      return false
    }
    this.set({ version, page, status: 'ready' })
    return true
  }

  start(): void {
    this.stopped = false
    this.schedule(this.options.delayMs ?? 15_000)
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    this.timer = setTimeout(() => void this.run(), ms)
  }

  private async run(): Promise<void> {
    this.failures = (await this.check()) ? 0 : this.failures + 1
    const soon = this.failures > 0 && this.failures <= MAX_QUICK_RETRIES
    this.schedule(soon ? (this.options.retryMs ?? 60_000) : (this.options.intervalMs ?? 4 * 3_600_000))
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  /** Installs an update that is ready. It does nothing for any other state. */
  install(): void {
    if (this.state?.status === 'ready') this.options.installer?.install()
  }
}
