import type { ChangeSnapshot } from './provider'
import type { LlmConfig, ToolId, CustomTool } from './llm'
import type { ChatEvent, ChatRequest } from './chat'
import type { SectionsState } from './sections'
import type { LaunchRequest } from './launch'
import type { MineResult, MineScope } from './my-changes'
import type { ChangeCommits, CommitInfo } from './commits'
import type { LocalRepoInfo } from './local'
import type { FileObject, FileStatus } from './diff'
import type { ImageDiffData } from './image-diff'
import type { AiStateView } from './ai'
import type { PendingComment, SubmitInput, ThreadsAnswer, UrlSubmitInput } from './comments'
import type { WatchMessage } from './watch'
import type { BuildProgress, BuildResult, CheckResult, ReviewSummary } from './review'
import type { ReviewStatus } from './review-status'
import type { UpdateState } from './update'

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export type RowId = 'git' | 'gitlab' | 'github' | 'jira' | 'ai' | 'root'
export type AccessKind = 'gitlab' | 'github' | 'jira'
export type RowState = 'ready' | 'missing' | 'too-old' | 'needs-login' | 'not-set-up'

/** One row of the Prerequisites screen (file 07 section 3.3). */
export interface PrereqRow {
  id: RowId
  name: string
  required: boolean
  /** True for GitLab and GitHub: one of the two must have a token. */
  forge?: boolean
  /** For the access rows: the saved hosts (never the tokens) and the host the form starts with. */
  /** For the AI tool row: the tool in use and the command of a custom tool. */
  ai?: { tool: ToolId; custom: CustomTool | null }
  access?: { kind: AccessKind; defaultHost: string; hosts: { host: string; email: string | null }[] }
  state: RowState
  version: string | null
  detail: string
  /** Muted extra line, for example a count of the repos found. */
  note: string | null
  /** Command shown in a code box with a Copy button. Never run by the app. */
  fixCommand: string | null
}

export interface ToolStatus {
  rows: PrereqRow[]
  workspaceRoot: string | null
  /** True when no required row has a problem (enables "Done"). */
  ready: boolean
}

/** The view settings that the window remembers: sort, filters, grouping and the open tab. The scope `home` holds those of the home page, `review:<slug>` those of one review, and `global` those that every screen shares. */
export type UiPrefs = Record<string, Record<string, unknown>>

export interface AppState {
  schemaVersion: number
  workspaceRoot?: string
  llm?: LlmConfig
  /** The colour theme id, or `system` (file shared/themes.ts). */
  theme?: string
  /** A folder of SKILL.md review skills, chosen by the user. */
  skillsFolder?: string
  firstRunDone: boolean
  reopenLastReview: boolean
  lastReview?: string
  recentReviews: { slug: string; openedAt: string }[]
  homeSort: { key: string; dir: 'asc' | 'desc' }
  /** True when an outside tool (an MCP client) may control the open window. Off unless the owner turns it on. */
  control?: boolean
}

/** The typed api exposed on window.codeDiff by the preload script. */
export interface CodeDiffApi {
  app: {
    /** `fresh: false` may reuse a scan of the workspace that is less than 30 seconds old. */
    checkTools(fresh?: boolean): Promise<ToolStatus>
    getState(): Promise<AppState>
    findRootCandidate(): Promise<string | null>
    chooseRoot(): Promise<Result<string> | null>
    setRoot(path: string): Promise<Result<string>>
  }
  local: {
    /** Open the folder dialog and read the repo of the folder: its worktrees and branches. Null when the dialog is canceled. */
    pick(): Promise<Result<LocalRepoInfo> | null>
    /** The worktrees and branches of the repo that holds a folder. */
    inspect(dir: string): Promise<Result<LocalRepoInfo>>
  }
  people: {
    /** A data URL for each picture url, or null when it is refused or cannot be downloaded. */
    avatars(urls: string[]): Promise<Record<string, string | null>>
  }
  reviews: {
    /** Adds changes and issues to an existing review. */
    addTo(input: { slug: string; urls: string; issues: string; title?: string }): Promise<Result<{ slug: string; addedChanges: number; addedIssues: number }>>
    list(): Promise<ReviewSummary[]>
    /** The status of one review summed over its changes, read from the forges. Null when nothing could be read. A read that is not forced may use a read of the last 30 seconds. */
    status(slug: string, force?: boolean): Promise<ReviewStatus | null>
    /** Shows the folder of a local change of a review in the file manager. The window sends the number, and the main process finds the folder in review.json, so the page never holds a path. */
    revealLocal(slug: string, iid: number): Promise<Result<true>>
    check(input: { urls: string; issues: string; slug: string; edit?: boolean }): Promise<Result<CheckResult>>
    create(input: {
      urls: string
      issues: string
      slug: string
      id: string
      title?: string
      overwrite: boolean
      pick?: string
      edit?: boolean
      dropFiles?: string[]
    }): Promise<Result<{ slug: string; problems: Record<string, string> }>>
    /** Remember the open time of a review (Last opened column). */
    open(slug: string): Promise<void>
    build(slug: string): Promise<Result<BuildResult>>
    cancelBuild(slug: string): Promise<void>
    onBuildProgress(cb: (p: BuildProgress) => void): () => void
    deleteInfo(slug: string): Promise<Result<{ path: string; pending: number }>>
    delete(slug: string): Promise<Result<true>>
    rename(slug: string, id: string): Promise<Result<{ id: string }>>
  }
  comments: {
    list(slug: string): Promise<Record<string, PendingComment>>
    save(slug: string, comment: PendingComment): Promise<Result<true>>
    remove(slug: string, id: string): Promise<Result<true>>
    /** `draft` is true when the comment is a saved draft, which is removed after the post. */
    post(slug: string, comment: PendingComment, draft: boolean): Promise<Result<ThreadsAnswer>>
  }
  notes: {
    delete(slug: string, mr: string, noteId: number): Promise<Result<ThreadsAnswer>>
    /** Change the text of a note of the viewer. */
    edit(slug: string, mr: string, noteId: number, body: string): Promise<Result<ThreadsAnswer>>
  }
  threads: {
    resolve(slug: string, mr: string, thread: string, resolved: boolean): Promise<Result<true>>
    /** Reads the threads of one change again, for example after a submitted review text. */
    read(slug: string, mr: string): Promise<Result<ThreadsAnswer>>
  }
  review: { submit(input: SubmitInput): Promise<Result<Record<string, string>>> }
  watch: {
    start(slug: string, heads: Record<string, string>): Promise<void>
    stop(slug: string): Promise<void>
    onEvent(cb: (m: WatchMessage) => void): () => void
  }
  issues: {
    /** The Markdown file of one issue, or the reason it cannot be given. */
    getFile(slug: string, key: string): Promise<Result<string>>
    /** Adds 1 to 20 keys or Jira URLs. Each refused value comes back with its reason. */
    add(slug: string, values: string[]): Promise<Result<{ added: string[]; problems: Record<string, string> }>>
    /** Opens the file dialog for spec files (.md, .txt, .html). The window gets a token and the names, never the paths. Null when canceled. */
    pickFiles(): Promise<{ pick: string; names: string[] } | null>
    /** Adds the files of a pick to the review as issues. */
    addFiles(slug: string, pick: string): Promise<Result<{ added: string[]; problems: Record<string, string> }>>
  }
  chat: {
    /** Starts one turn of a chat. The lines arrive through onEvent until the end message. */
    start(req: ChatRequest): Promise<Result<{ id: string }>>
    cancel(id: string): Promise<void>
    onEvent(cb: (e: ChatEvent) => void): () => void
  }
  sections: {
    get(slug: string): Promise<SectionsState>
    /** The reader opened the Summarised view: write the page when it is missing or out of date. It returns at once. */
    start(slug: string): Promise<void>
    onState(cb: (m: { slug: string; state: SectionsState }) => void): () => void
  }
  ai: {
    get(slug: string): Promise<AiStateView | null>
    start(req: {
      slug: string
      kind: 'review' | 'ac'
      skill?: string
      model: string
      effort?: string | null
      withoutIssues: string[]
    }): Promise<Result<AiStateView>>
    stop(slug: string, kind: 'review' | 'ac'): Promise<void>
    setPicks(p: { slug: string; skill: string | null; model: string | null; acModel: string | null; acEffort: string | null }): Promise<AiStateView | null>
    pickSkillsFolder(slug: string): Promise<AiStateView | null>
    onChanged(cb: (m: { slug: string; state: AiStateView | null }) => void): () => void
  }
  llm: {
    get(): Promise<LlmConfig>
    /** Saves the AI tool. Refuses a custom tool with no command. */
    set(config: LlmConfig): Promise<Result<true>>
  }
  access: {
    /** Checks the token against the service and saves it encrypted. Resolves with the account name. */
    save(input: { kind: AccessKind; host: string; token: string; email?: string }): Promise<Result<string>>
    remove(kind: AccessKind, host: string): Promise<void>
  }
  dev: {
    readChange(url: string): Promise<Result<ChangeSnapshot>>
  }
  prefs: {
    /** Every saved view setting, by scope. Read once when the window opens. */
    get(): Promise<UiPrefs>
    /** Saves one setting of a scope. */
    set(scope: string, key: string, value: unknown): Promise<void>
  }
  viewed: {
    /** The keys of every viewed commit, for all reviews, from the central file. Read once when the window opens. */
    get(): Promise<string[]>
    /** Adds and removes commit marks in the central file. */
    change(add: string[], remove: string[]): Promise<void>
  }
  theme: {
    /** The saved theme id, or `system`. */
    get(): Promise<string>
    /** Saves a theme. Resolves with the id that was saved. */
    choose(id: string): Promise<string>
    /** The theme changed, for example from the Theme menu. */
    onSet(cb: (id: string) => void): () => void
  }
  commits: {
    /** The commits of a change that touch a file, oldest first. `upTo` stops at an older head of the change. */
    list(a: { slug: string; mr: string; path: string; oldPath: string; upTo?: string }): Promise<Result<CommitInfo[]>>
    /** The file as one commit of the change changed it, or with `from`, as the commits after `from` up to `sha` changed it. */
    file(a: { slug: string; mr: string; path: string; oldPath: string; sha: string; from?: string }): Promise<Result<FileObject>>
    /** The commits of a change, and for each file the commits that touch it, from one read of the history. */
    byFile(a: { slug: string; mr: string }): Promise<Result<ChangeCommits>>
    /** All the commits of a change, oldest first, with author, date and subject. */
    ofChange(a: { slug: string; mr: string }): Promise<Result<CommitInfo[]>>
  }
  images: {
    /** The old and the new picture of a file of a change, as data URLs. With `sha`, the picture as that commit changed it, or with `from`, as the commits after `from` up to `sha` changed it. */
    read(a: { slug: string; mr: string; path: string; oldPath: string; status: FileStatus; sha?: string; from?: string }): Promise<Result<ImageDiffData>>
  }
  launch: {
    /** The request from outside the app that is waiting, if any. Taking it clears it. */
    take(): Promise<LaunchRequest | null>
    /** A request arrived while the app was open. Take it with `take`. */
    onNew(cb: () => void): () => void
  }
  changes: {
    /** The changes assigned to the user and the ones with the user as reviewer, from every saved GitLab and GitHub access. A scope reads only the open part or only the merged and closed part. */
    mine(scope?: MineScope): Promise<MineResult>
    /** The full snapshot of one change, the same data as a review reads. The main process keeps it while the updated time stays the same. */
    snapshot(req: { url: string; updatedAt: string }): Promise<Result<ChangeSnapshot>>
    /** Forgets the kept snapshots of these changes, so the next ask reads them again. */
    dropSnapshots(urls: string[]): Promise<void>
    /** The actions of the review (approve, revoke, review text, mark as ready or draft), by change url. Answers like review.submit, with the error text of each failed url. */
    submit(req: UrlSubmitInput): Promise<Result<Record<string, string>>>
  }
  /** The control interface: an outside tool asks the window for something, and the window answers. */
  control: {
    /** A request from an outside tool. The window runs it and gives the answer to `reply`. Returns an unsubscribe function. */
    onRequest(cb: (req: { id: number; tool: string; args: Record<string, unknown> }) => void): () => void
    reply(id: number, answer: { ok: true; result: unknown } | { ok: false; error: string }): Promise<void>
  }
  update: {
    /** The newer version that the app found, if any. */
    get(): Promise<UpdateState | null>
    /** Closes the app, installs the update that is ready and starts the app again. */
    install(): Promise<void>
    /** The app found or downloaded a newer version. */
    onChanged(cb: (state: UpdateState) => void): () => void
  }
  events: {
    /** Developer menu item. Returns an unsubscribe function (file 05 section 9.3, push channels). */
    onOpenDev(cb: () => void): () => void
    /** Settings menu item Prerequisites. Returns an unsubscribe function. */
    onOpenPrereq(cb: () => void): () => void
  }
  system: {
    copyText(text: string): Promise<void>
    openExternal(url: string): Promise<Result<true>>
  }
}
