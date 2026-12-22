import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { PendingComment, ThreadsAnswer } from '@shared/comments'
import type { Person } from '@shared/provider'
import type { BuildResult, BuiltMr } from '@shared/review'
import type { ChangeCommits } from '@shared/commits'
import { acceptSection, unacceptSection, viewedId, type Accepted, type SectionsDocument, type SectionsState } from '@shared/sections'
import { fingerprintOf } from '@shared/viewed-links'
import type { ViewedFile } from '@shared/control-viewed'
import { applyViewedChange, deriveViewed, isCommitMark, migrateLegacy, upgradeCommitMarks, type FileCommits } from '@shared/viewed-commits'
import type { AiStateView } from '@shared/ai'
import type { WatchEvent } from '@shared/watch'
import { api } from '../api'
import { savedCommitMarks, saveCommitMarks } from '../viewed-store'
import { setActiveReview } from '../control'
import type { RowAction } from './ChangesTable'

/** What every part of the review screen reads and changes: the live data, the drafts and the toast. */
export interface ReviewCtx {
  slug: string
  viewer: string
  data: BuildResult
  people: Record<string, Person>
  drafts: Record<string, PendingComment>
  mrByKey(key: string): BuiltMr | undefined
  toast(text: string): void
  applyThreads(key: string, answer: ThreadsAnswer): void
  setThreadResolved(key: string, threadId: string, resolved: boolean): void
  /** Saves a draft. Resolves with an error text, or null on success. */
  saveDraft(c: PendingComment): Promise<string | null>
  removeDraft(id: string): Promise<void>
  /** Post a typed comment or a saved draft. Resolves with an error text, or null on success. */
  post(c: PendingComment, isDraft: boolean): Promise<string | null>
  deleteNote(mr: string, noteId: number): Promise<string | null>
  editNote(mr: string, noteId: number, body: string): Promise<string | null>
  resolve(mr: string, threadId: string, resolved: boolean): Promise<string | null>
  /** Builds the review again. A hot reload (the default) keeps the screen and swaps in the new data. `hard` clears the screen and shows the build page. */
  reload(hard?: boolean): void
  /** True while a hot reload builds in the background. */
  refreshing: boolean
  /** The error of the last failed hot reload, or null. */
  refreshError: string | null
  /** Shows an action that worked, without a rebuild of the review: an approval, a revoke, a draft or ready mark, or a reopen. */
  applyInPlace(keys: string[], action: RowAction | 'changes'): void
  refreshBanner: string[] | null
  /** The file the reviewer looks at now, for the review chat. */
  screen: { path: string; where: string } | null
  setScreen(s: { path: string; where: string } | null): void
  /** Requests from an action card. The Diff tab acts on them. */
  nav: { mr: string; path: string; line: number | null; nonce: number } | null
  requestOpen(mr: string, path: string, line: number | null): void
  viewedRequest: { mr: string; paths: string[]; nonce: number } | null
  requestViewed(mr: string, paths: string[]): void
  /** The Summarised page. The saved page is withheld while a run is pending. */
  sections: SectionsState
  /** The AI review and the acceptance criteria check. Null until the first answer. */
  ai: AiStateView | null
  /**
   * The files marked as viewed, by entry id, and the commit marks (`commit:<path>@<sha>`).
   * The app stores a mark for each commit only, and the marks of every review are in one central file. A file is in this set when every commit that changed it is viewed,
   * and marking a file marks all its commits.
   */
  viewed: Set<string>
  setViewed: React.Dispatch<React.SetStateAction<Set<string>>>
  /** The id that the viewed mark of a commit of a file uses. It is the commit, except for the uncommitted work of a local change, where it is the hash of the file. */
  markSha(mrKey: string, path: string, sha: string): string
  /** A note for the reviewer when files changed after they were viewed, with the commits that stay viewed. Null when there is none. */
  staleNote: string | null
  clearStaleNote(): void
  /** The sections that the reviewer accepted. Accepting and un-accepting change the viewed marks of the files of the section, by the rules in the shared module. */
  accepted: Accepted
  setSectionAccepted(doc: SectionsDocument, id: string, on: boolean): void
  /** What the control interface needs to read and change the viewed marks: the files with their commits, the commits of each change, the stored marks and one edit. */
  control: { files: ViewedFile[]; order: Record<string, string[]>; marks: Set<string>; edit(add: string[], remove: string[]): void }
}

const Ctx = createContext<ReviewCtx | null>(null)
export const useReview = (): ReviewCtx => {
  const c = useContext(Ctx)
  if (!c) throw new Error('useReview needs a ReviewProvider')
  return c
}

/** The review context, or null on a screen that has no review, such as the home lists. */
export const useOptionalReview = (): ReviewCtx | null => useContext(Ctx)

/** True when the window is visible and has focus, so the user can see the screen. */
function isOnScreen(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus()
}

export function ReviewProvider(props: {
  slug: string
  result: BuildResult
  onReload: (hard?: boolean) => void
  refreshing: boolean
  refreshError: string | null
  children: React.ReactNode
}): React.JSX.Element {
  const { slug } = props
  const [data, setData] = useState<BuildResult>(props.result)
  const [livePeople, setLivePeople] = useState<Record<string, Person>>({})
  const [drafts, setDrafts] = useState<Record<string, PendingComment>>({})
  const [toastText, setToastText] = useState<string | null>(null)
  const [banner, setBanner] = useState<string[] | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [screen, setScreen] = useState<{ path: string; where: string } | null>(null)
  const [nav, setNav] = useState<ReviewCtx['nav']>(null)
  const [viewedRequest, setViewedRequest] = useState<ReviewCtx['viewedRequest']>(null)
  const nonce = useRef(0)
  const [sections, setSections] = useState<SectionsState>({ pending: false, context: null, error: null, document: null, problems: [] })

  // The sections arrive with no reload, because a reload loses chats and unsent comments.
  useEffect(() => {
    void api.sections.get(slug).then(setSections)
    return api.sections.onState((m) => m.slug === slug && setSections(m.state))
  }, [slug, props.result])

  // The marks: one mark for each viewed commit of a file, which come from the central file and belong to no review, and the marks of whole files of this review
  // (a file with no commits, a stacked file). A mark on a whole file, or a commit mark that names a change, comes from an older version and is turned into commit marks below.
  const [marks, setMarks] = useState<Set<string>>(() => {
    let own: string[] = []
    try {
      own = JSON.parse(localStorage.getItem(`codediff:viewed:${slug}`) ?? '[]') as string[]
    } catch {
      /* storage can be blocked */
    }
    return upgradeCommitMarks([...own, ...savedCommitMarks()])
  })
  const marksRef = useRef(marks)
  marksRef.current = marks
  useEffect(() => {
    const all = [...marks]
    saveCommitMarks(new Set(all.filter(isCommitMark)))
    try {
      localStorage.setItem(`codediff:viewed:${slug}`, JSON.stringify(all.filter((k) => !isCommitMark(k))))
    } catch {
      /* storage can be blocked: the marks then last until the window closes */
    }
  }, [slug, marks])
  // The commits of each change, from one read of its history, and the files that each commit touches.
  const [changeCommits, setChangeCommits] = useState<Record<string, ChangeCommits>>({})
  const [commitsLoaded, setCommitsLoaded] = useState(false)
  const headsKey = data.mrs.map((m) => `${m.key}@${m.snapshot.info.diffRefs.head}`).join(',')
  useEffect(() => {
    let alive = true
    void Promise.all(
      data.mrs.map(async (m) => {
        const answer = await api.commits.byFile({ slug, mr: m.key })
        return [m.key, answer.ok ? answer.value : null] as const
      })
    ).then((list) => {
      if (!alive) return
      setChangeCommits(Object.fromEntries(list.filter((x): x is readonly [string, ChangeCommits] => x[1] !== null)))
      setCommitsLoaded(true)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, headsKey])
  const fileCommits = useMemo(() => {
    const out = new Map<string, FileCommits>()
    for (const m of data.mrs) {
      const cc = changeCommits[m.key]
      if (!cc) continue
      const at = new Map(cc.order.map((sha, i) => [sha, i]))
      for (const file of m.files) {
        const shas = [...new Set([...(cc.files[file.path] ?? []), ...(cc.files[file.oldPath] ?? [])])]
          .sort((x, y) => (at.get(x) ?? 0) - (at.get(y) ?? 0))
          // The uncommitted work is marked by the hash of the file, so the mark ends when the file changes again.
          .map((sha) => (cc.uncommitted?.sha === sha ? (cc.uncommitted.blobs[file.path] ?? sha) : sha))
        out.set(viewedId(m.key, file.path), { path: file.path, shas, order: cc.order, fp: fingerprintOf(file) })
      }
    }
    return out
  }, [data.mrs, changeCommits])
  const filesRef = useRef(fileCommits)
  filesRef.current = fileCommits
  const viewed = useMemo(() => deriveViewed(marks, fileCommits), [marks, fileCommits])
  const setViewed = useCallback<React.Dispatch<React.SetStateAction<Set<string>>>>((update) => {
    setMarks((prev) => {
      const before = deriveViewed(prev, filesRef.current)
      const after = typeof update === 'function' ? update(before) : update
      return applyViewedChange(prev, before, after, filesRef.current)
    })
  }, [])
  const markSha = useCallback(
    (mrKey: string, path: string, sha: string): string => {
      const u = changeCommits[mrKey]?.uncommitted
      return u && u.sha === sha ? (u.blobs[path] ?? sha) : sha
    },
    [changeCommits]
  )
  // The control interface reads the files with their commits and changes the marks. `sha` is the real commit and `mark` is the id that the mark uses.
  const controlFiles = useMemo<ViewedFile[]>(
    () =>
      data.mrs.flatMap((m) => {
        // A change whose commits could not be read (it has no local clone) still lists its files, with no commits, so a tool can mark each file as a whole.
        const cc = changeCommits[m.key]
        const at = new Map((cc?.order ?? []).map((sha, i) => [sha, i]))
        return m.files.map((file) => {
          const shas = cc
            ? [...new Set([...(cc.files[file.path] ?? []), ...(cc.files[file.oldPath] ?? [])])].sort((x, y) => (at.get(x) ?? 0) - (at.get(y) ?? 0))
            : []
          return {
            id: viewedId(m.key, file.path),
            mr: m.key,
            path: file.path,
            oldPath: file.oldPath,
            commits: shas.map((sha) => ({ sha, mark: cc?.uncommitted?.sha === sha ? (cc.uncommitted.blobs[file.path] ?? sha) : sha }))
          }
        })
      }),
    [data.mrs, changeCommits]
  )
  const controlOrder = useMemo(() => Object.fromEntries(Object.entries(changeCommits).map(([k, cc]) => [k, cc.order])), [changeCommits])
  const editMarks = useCallback((add: string[], remove: string[]) => {
    setMarks((prev) => {
      const next = new Set(prev)
      for (const k of remove) next.delete(k)
      for (const k of add) next.add(k)
      return next
    })
  }, [])
  const [staleNote, setStaleNote] = useState<string | null>(null)
  const [viewedReady, setViewedReady] = useState(false)
  // Once the commits are known: turn the marks of an older version into commit marks, and say which files changed since they were viewed.
  useEffect(() => {
    if (!commitsLoaded || viewedReady) return
    const read = <T,>(key: string, fallback: T): T => {
      try {
        return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
      } catch {
        return fallback
      }
    }
    const migrated = migrateLegacy(marksRef.current, filesRef.current, read(`codediff:viewed-at:${slug}`, {}))
    if (migrated.changed) setMarks(migrated.marks)
    try {
      localStorage.removeItem(`codediff:viewed-at:${slug}`)
    } catch {
      /* storage can be blocked */
    }
    const now = deriveViewed(migrated.marks, filesRef.current)
    const dropped = read<string[]>(`codediff:viewed-files:${slug}`, []).filter((id) => (filesRef.current.get(id)?.shas.length ?? 0) > 0 && !now.has(id))
    const n = migrated.stale + dropped.length
    if (n > 0)
      setStaleNote(`${n} ${n === 1 ? 'file changed' : 'files changed'} after you viewed ${n === 1 ? 'it' : 'them'}. The commits you had seen stay viewed.`)
    setViewedReady(true)
  }, [commitsLoaded, viewedReady, slug])
  // The files that were fully viewed at the end, so the next start can tell which of them got new commits.
  useEffect(() => {
    if (!viewedReady) return
    try {
      const done = [...viewed].filter((id) => (fileCommits.get(id)?.shas.length ?? 0) > 0)
      localStorage.setItem(`codediff:viewed-files:${slug}`, JSON.stringify(done))
    } catch {
      /* storage can be blocked */
    }
  }, [slug, viewed, fileCommits, viewedReady])
  // The sections that the reviewer accepted, each with the files it had then. Kept on this machine for each review, as the viewed marks are.
  const [accepted, setAccepted] = useState<Accepted>(() => {
    try {
      return JSON.parse(localStorage.getItem(`codediff:accepted:${slug}`) ?? '{}') as Accepted
    } catch {
      return {}
    }
  })
  const acceptedRef = useRef(accepted)
  acceptedRef.current = accepted
  useEffect(() => {
    try {
      localStorage.setItem(`codediff:accepted:${slug}`, JSON.stringify(accepted))
    } catch {
      /* storage can be blocked */
    }
  }, [slug, accepted])
  const setSectionAccepted = useCallback(
    (doc: SectionsDocument, id: string, on: boolean) => {
      if (on) {
        const r = acceptSection(doc, acceptedRef.current, id)
        acceptedRef.current = r.accepted
        setAccepted(r.accepted)
        setViewed((v) => new Set([...v, ...r.mark]))
      } else {
        const r = unacceptSection(doc, acceptedRef.current, id)
        acceptedRef.current = r.accepted
        setAccepted(r.accepted)
        setViewed((v) => new Set([...v].filter((k) => !r.unmark.includes(k))))
      }
    },
    [setViewed]
  )
  const [ai, setAi] = useState<AiStateView | null>(null)
  const announced = useRef<string | null>(null)
  useEffect(() => {
    void api.ai.get(slug).then(setAi)
    return api.ai.onChanged((m) => m.slug === slug && setAi(m.state))
  }, [slug, props.result])
  // Drafts of a finished AI review join the pending comments once, with a toast (file 04 section 7.9)
  useEffect(() => {
    const run = ai?.review
    if (!run || run.state !== 'done' || !run.drafts || announced.current === run.startedAt) return
    announced.current = run.startedAt
    void api.comments.list(slug).then((all) => {
      setDrafts(all)
      const n = (run.drafts ?? []).filter((id) => all[id]).length
      if (n > 0) toast(`${n} AI draft(s) arrived, not posted yet. Press c on the Diff tab to walk the comments.`)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai?.review?.state, ai?.review?.startedAt])

  useEffect(() => {
    setData(props.result)
    setBanner(null)
  }, [props.result])

  useEffect(() => {
    void api.comments.list(slug).then(setDrafts)
  }, [slug, props.result])

  const toast = useCallback((text: string) => {
    setToastText(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastText(null), 6000)
  }, [])

  const updateMr = useCallback((key: string, fn: (m: BuiltMr) => BuiltMr) => setData((d) => ({ ...d, mrs: d.mrs.map((m) => (m.key === key ? fn(m) : m)) })), [])

  const pendingChange = useRef(false)
  const { onReload } = props
  useEffect(() => {
    const back = (): void => {
      if (!pendingChange.current || !isOnScreen()) return
      pendingChange.current = false
      onReload(false)
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [onReload])

  // The watcher starts after the build, with the head commit of each change (file 05 section 7.1).
  useEffect(() => {
    const heads = Object.fromEntries(props.result.mrs.filter((m) => !m.noDiff).map((m) => [m.key, m.snapshot.info.diffRefs.head]))
    void api.watch.start(slug, heads)
    const off = api.watch.onEvent((msg) => {
      if (msg.slug !== slug) return
      const e: WatchEvent = msg.event
      if (e.type === 'changed') {
        // Away from the screen there is nobody to read a banner. The change waits and the page reloads when the window is back.
        if (isOnScreen()) setBanner(e.mrs)
        else pendingChange.current = true
      } else if (e.type === 'status')
        updateMr(e.mr, (m) => ({ ...m, snapshot: { ...m.snapshot, info: { ...m.snapshot.info, state: e.status.state, draft: e.status.draft } } }))
      else if (e.type === 'approvals') {
        updateMr(e.mr, (m) => ({ ...m, snapshot: { ...m.snapshot, approvals: e.approvals } }))
        setLivePeople((p) => ({ ...p, ...e.people }))
      } else if (e.type === 'threads') {
        updateMr(e.mr, (m) => ({ ...m, snapshot: { ...m.snapshot, threads: e.threads } }))
        setLivePeople((p) => ({ ...p, ...e.people }))
      }
    })
    return () => {
      off()
      void api.watch.stop(slug)
    }
  }, [slug, props.result, updateMr])

  const people = useMemo(() => Object.assign({}, ...data.mrs.map((m) => m.snapshot.people), livePeople) as Record<string, Person>, [data, livePeople])

  const applyThreads = useCallback(
    (key: string, a: ThreadsAnswer) => {
      if (!a.readBack) return
      updateMr(key, (m) => ({ ...m, snapshot: { ...m.snapshot, threads: a.threads } }))
      setLivePeople((p) => ({ ...p, ...a.people }))
    },
    [updateMr]
  )

  const ctx: ReviewCtx = {
    slug,
    viewer: data.viewer,
    data,
    people,
    drafts,
    mrByKey: (key) => data.mrs.find((m) => m.key === key),
    toast,
    applyThreads,
    setThreadResolved: (key, id, resolved) =>
      updateMr(key, (m) => ({ ...m, snapshot: { ...m.snapshot, threads: m.snapshot.threads.map((t) => (t.id === id ? { ...t, resolved } : t)) } })),
    saveDraft: async (c) => {
      const r = await api.comments.save(slug, c)
      if (!r.ok) return r.error
      setDrafts((d) => ({ ...d, [c.id]: c }))
      return null
    },
    removeDraft: async (id) => {
      setDrafts((d) => {
        const n = { ...d }
        delete n[id]
        return n
      })
      await api.comments.remove(slug, id)
    },
    post: async (c, isDraft) => {
      const r = await api.comments.post(slug, c, isDraft)
      if (!r.ok) return r.error
      if (isDraft) setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => id !== c.id)))
      const iid = c.mr.slice(c.mr.lastIndexOf('!') + 1)
      if (r.value.readBack) {
        applyThreads(c.mr, r.value)
        toast(`Posted on !${iid}.`)
      } else toast(`Posted on !${iid}. Refresh the review to see it.`)
      return null
    },
    deleteNote: async (mr, noteId) => {
      const r = await api.notes.delete(slug, mr, noteId)
      if (!r.ok) return r.error
      applyThreads(mr, r.value)
      return null
    },
    editNote: async (mr, noteId, body) => {
      const r = await api.notes.edit(slug, mr, noteId, body)
      if (!r.ok) return r.error
      applyThreads(mr, r.value)
      return null
    },
    resolve: async (mr, id, resolved) => {
      const r = await api.threads.resolve(slug, mr, id, resolved)
      if (!r.ok) return r.error
      return null
    },
    reload: props.onReload,
    refreshing: props.refreshing,
    refreshError: props.refreshError,
    applyInPlace: (keys, action) =>
      keys.forEach((key) =>
        updateMr(key, (m) => {
          const s = m.snapshot
          const a = s.approvals
          switch (action) {
            case 'approve':
              return {
                ...m,
                snapshot: {
                  ...s,
                  approvals: {
                    ...a,
                    approvedBy: [...a.approvedBy.filter((u) => u !== data.viewer), data.viewer],
                    userHasApproved: true,
                    userCanApprove: false
                  },
                  viewerState: 'approved'
                }
              }
            case 'revoke':
              return {
                ...m,
                snapshot: {
                  ...s,
                  approvals: { ...a, approvedBy: a.approvedBy.filter((u) => u !== data.viewer), userHasApproved: false, userCanApprove: true },
                  viewerState: 'unapproved'
                }
              }
            case 'changes':
              return {
                ...m,
                snapshot: {
                  ...s,
                  approvals: { ...a, approvedBy: a.approvedBy.filter((u) => u !== data.viewer), userHasApproved: false },
                  viewerState: 'requested_changes'
                }
              }
            case 'mark-ready':
              return { ...m, snapshot: { ...s, info: { ...s.info, draft: false } } }
            case 'mark-draft':
              return { ...m, snapshot: { ...s, info: { ...s.info, draft: true } } }
            case 'reopen':
              return { ...m, snapshot: { ...s, info: { ...s.info, state: 'opened' } } }
          }
        })
      ),
    refreshBanner: banner,
    screen,
    setScreen,
    nav,
    requestOpen: (mr, path, line) => setNav({ mr, path, line, nonce: ++nonce.current }),
    viewedRequest,
    requestViewed: (mr, paths) => setViewedRequest({ mr, paths, nonce: ++nonce.current }),
    sections,
    accepted,
    setSectionAccepted,
    control: { files: controlFiles, order: controlOrder, marks, edit: editMarks },
    ai,
    viewed,
    setViewed,
    markSha,
    staleNote,
    clearStaleNote: () => setStaleNote(null)
  }

  // The control interface reads the newest state of this review through a function, so it never holds an old render.
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  useEffect(() => {
    setActiveReview(() => ctxRef.current)
    return () => setActiveReview(null)
  }, [])

  return (
    <Ctx.Provider value={ctx}>
      {props.children}
      {toastText && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
    </Ctx.Provider>
  )
}
