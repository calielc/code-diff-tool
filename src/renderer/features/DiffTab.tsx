import { mrStateKey } from '@shared/mr-table'
import { STATE_TEXT } from './ChangesTable'
import { fullDateTime, relativeTime } from '@shared/relative-time'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import type { CommitInfo } from '@shared/commits'
import { countKinds, fileKind, FILE_KINDS, visibleKinds } from '@shared/file-kinds'
import { newCommentId, type PendingComment } from '@shared/comments'
import type { FileObject, LevelName, LineObj } from '@shared/diff'
import type { DiffRefs } from '@shared/provider'
import type { BuildResult } from '@shared/review'
import {
  commentKindOf,
  conversationThreads,
  draftAtLine,
  fileThreads,
  isFileDraft,
  positionMatchesLine,
  threadCounts,
  threadOnFile,
  threadsAtLine,
  type CommentKind
} from '@shared/threads'
import { clampTreeWidth, nextTreeWidth, parseStoredTreeWidth, treeWidthFromPointer } from '@shared/tree-width'
import { parseBool, parseChoice, parseChoices, parseText } from '@shared/view-prefs'
import { api } from '../api'
import { GLOBAL, reviewScope, usePref } from '../prefs'
import { nav, useNavField } from '../nav'
import { parseContext, withContext, type ContextSetting } from '@shared/context'
import { IMAGE_VIEWS, previewMime, type ImageView } from '@shared/image-diff'
import { ViewControls, type LayoutName } from './ViewControls'
import { Code, SyntaxNotice } from '../highlight/Code'
import { ImageDiff } from './ImageDiff'
import { FindBar } from './FindBar'
import { ChangeMap } from './ChangeMap'
import { changeBlocks, finalBlocks } from '@shared/change-runs'
import { isMarkdownPath } from '@shared/markdown-preview'
import { MarkdownPreview } from './MarkdownPreview'
import { useFileHighlight } from '../highlight/useFileHighlight'
import { useReview } from './review-context'
import { SubmitDialog, reviewable } from './SubmitDialog'
import { viewedId } from '@shared/sections'
import { commitKey } from '@shared/viewed-commits'
import { linkedViewedIds, stackedId, type LinkedPart } from '@shared/viewed-links'
import { SectionsStatus, SectionsView } from './SectionsView'
import { intraMapOf } from './intra-marks'
import { LineChat } from './LineChat'
import { CommentForm, ConversationBox, DraftCard, ThreadCard } from './ThreadViews'

type ViewName = 'mr' | 'combined' | 'summarised'

const STATE_CHIP: Record<string, string> = { merged: 'Merged · read-only', closed: 'Closed · read-only', opened: 'Open', locked: 'Locked' }
const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '')
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1)

/** The three noise buttons. The ids are the internal level names (file 02 section 2). */
const NOISE: { id: LevelName; label: string; hint: string }[] = [
  { id: 'strict', label: 'Code only', hint: 'Code only: hides blank lines, whitespace, imports, comments and mechanical modifiers' },
  { id: 'basic', label: '+ Mechanical', hint: 'Code and mechanical changes: hides blank lines, whitespace, imports and moved namespaces' },
  { id: 'raw', label: 'All', hint: "Everything: follows git's own diff" }
]

const STATUS_WORD = { A: 'New', M: 'Modified', D: 'Deleted', R: 'Renamed' } as const

/** One file of the current view. */
interface Entry {
  id: string
  repo: string
  /** The MR row or part row under the repo. */
  groupKey: string
  groupLabel: string
  groupTip: string
  file: FileObject
  scope: string
  /** The change that owns the file in Linear. Null in Stacked, where each line has its own target. */
  mrKey: string | null
  /** The changes of the part, in Stacked. */
  partMrs: string[]
  /** The changes of the part that change this file, in Stacked. Empty in Linear. */
  touchedBy: { label: string; title: string }[]
  /** The change and the commit whose code the line chat reads. */
  chatMr: string
  chatSha: string
  /** The state of the owning change, for the chip of its group. */
  stateChip?: string
}

interface TreeNode {
  key: string
  kind: 'repo' | 'group' | 'folder' | 'file'
  name: string
  tip?: string
  /** The state of the change of a group, for its chip. */
  chip?: string
  children: TreeNode[]
  entry?: Entry
}

/** The most commit chips in the header of a file. The older commits go in the "+N more" list. */
const COMMIT_CHIPS = 10

/** In Stacked, how many change requests of the part change a file. A hover lists them. Nothing shows in Linear, where a file has one owner. */
function StackBadge(props: { touchedBy: Entry['touchedBy'] }): React.JSX.Element | null {
  const { touchedBy } = props
  if (touchedBy.length === 0) return null
  const tip = `In ${touchedBy.length} change ${touchedBy.length === 1 ? 'request' : 'requests'}:\n${touchedBy.map((t) => `${t.label} ${t.title}`).join('\n')}`
  return (
    <span className="stackbadge" title={tip} data-testid="stack-badge" aria-label={tip.replace(/\n/g, ', ')}>
      <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M8 2 14 5 8 8 2 5Z" />
        <path d="m2 8 6 3 6-3" />
        <path d="m2 11 6 3 6-3" />
      </svg>
      {touchedBy.length}
    </span>
  )
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage can be blocked */
  }
}

const partIdOf = (repo: string, n: number): string => `${repo}~${n}`
const iidOf = (key: string): string => key.slice(key.lastIndexOf('!') + 1)

/** What the tree and the Threads box call a change: `!<number>`, or `Local · <branch>` for a local change. */
const labelOf = (result: BuildResult, key: string): string => {
  const m = result.mrs.find((x) => x.key === key)
  return m?.snapshot.info.ref.provider === 'local' ? `Local · ${m.snapshot.info.sourceBranch}` : `!${iidOf(key)}`
}

/** The parts of the Stacked view, with the ids that its files use. */
function partsOf(result: BuildResult): LinkedPart[] {
  const partNo = new Map<string, number>()
  return result.combined.map((p) => {
    const n = (partNo.get(p.repo) ?? 0) + 1
    partNo.set(p.repo, n)
    return { id: partIdOf(p.repo, n), mrs: p.mrs }
  })
}

/** The changes in the order of `keys`. A change that is not in `keys` keeps its place after the others. */
function inOrder(mrs: BuildResult['mrs'], keys: string[]): BuildResult['mrs'] {
  const rank = new Map(keys.map((k, i) => [k, i]))
  return [...mrs].sort((a, b) => (rank.get(a.key) ?? keys.length) - (rank.get(b.key) ?? keys.length))
}

function entriesOf(result: BuildResult, view: ViewName): Entry[] {
  if (view === 'mr' || view === 'summarised') {
    return result.mrs.flatMap((m) =>
      m.files.map((file) => ({
        id: viewedId(m.key, file.path),
        repo: m.repo,
        groupKey: m.key,
        groupLabel: labelOf(result, m.key),
        groupTip: m.snapshot.info.title,
        file,
        scope: `${m.key} · ${m.repo}`,
        mrKey: m.key,
        partMrs: [],
        touchedBy: [],
        chatMr: m.key,
        chatSha: m.snapshot.info.diffRefs.head,
        stateChip: m.snapshot.info.state === 'locked' ? 'Locked' : STATE_TEXT[mrStateKey(m.snapshot.info)]
      }))
    )
  }
  const partNo = new Map<string, number>()
  return result.combined.flatMap((p) => {
    const n = (partNo.get(p.repo) ?? 0) + 1
    partNo.set(p.repo, n)
    const nums = p.mrs.map((k) => labelOf(result, k))
    const label = p.mrs.length > 3 ? `${nums[0]} … (${p.mrs.length} change requests)` : nums.join(', ')
    const touchedBy = (file: FileObject): Entry['touchedBy'] =>
      p.mrs.flatMap((k) => {
        const m = result.mrs.find((x) => x.key === k)
        return m?.files.some((f) => f.path === file.path || f.oldPath === file.path) ? [{ label: labelOf(result, k), title: m.snapshot.info.title }] : []
      })
    return p.files.map((file) => ({
      id: stackedId(partIdOf(p.repo, n), file.path),
      repo: p.repo,
      groupKey: partIdOf(p.repo, n),
      groupLabel: `Part ${n} · ${label}`,
      groupTip: p.reason ?? 'The first part',
      file,
      scope: `stacked · ${p.repo} · ${nums.join(', ')}`,
      mrKey: null,
      partMrs: p.mrs,
      touchedBy: touchedBy(file),
      chatMr: p.mrs[0],
      chatSha: p.headSha ?? ''
    }))
  })
}

/** Repo, then MR or part, then folders, then files. A folder with one child folder joins it (file 02 section 5.4). */
function buildTree(entries: Entry[]): TreeNode[] {
  const repos: TreeNode[] = []
  for (const e of entries) {
    let repo = repos.find((r) => r.name === e.repo)
    if (!repo) repos.push((repo = { key: `r:${e.repo}`, kind: 'repo', name: e.repo, children: [] }))
    let group = repo.children.find((g) => g.key === `g:${e.groupKey}`)
    if (!group) repo.children.push((group = { key: `g:${e.groupKey}`, kind: 'group', name: e.groupLabel, tip: e.groupTip, chip: e.stateChip, children: [] }))
    const parts = e.file.path.split('/')
    let level = group.children
    let prefix = `${e.groupKey}`
    for (const seg of parts.slice(0, -1)) {
      prefix += `/${seg}`
      let folder = level.find((n) => n.kind === 'folder' && n.name === seg)
      if (!folder) level.push((folder = { key: `f:${prefix}`, kind: 'folder', name: seg, children: [] }))
      level = folder.children
    }
    level.push({ key: e.id, kind: 'file', name: parts[parts.length - 1], tip: e.file.path, children: [], entry: e })
  }
  const sortNodes = (nodes: TreeNode[]): void => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1)) // subfolders before files
    nodes.forEach((n) => sortNodes(n.children))
  }
  const join = (n: TreeNode): void => {
    n.children.forEach(join)
    while (n.kind === 'folder' && n.children.length === 1 && n.children[0].kind === 'folder') {
      const c = n.children[0]
      n.name = `${n.name}/${c.name}`
      n.key = c.key
      n.children = c.children
    }
  }
  repos.forEach((r) => r.children.forEach((g) => sortNodes(g.children))) // the changes and parts keep the order of the entries
  repos.forEach(join)
  return repos
}

/** The tooltip of a name: the full name, and under it the path or the title of the change when there is one. */
const nameTip = (n: TreeNode): string => (n.tip && n.tip !== n.name ? `${n.name}\n${n.tip}` : n.name)

const filesOf = (n: TreeNode): Entry[] => (n.entry ? [n.entry] : n.children.flatMap(filesOf))

/** `visible` tells which MRs the toggles of the Code changes tab show. `mode` is `summarised` for the Summarised tab, which always shows the page of sections. */
export function DiffTab(props: {
  mode: 'summarised' | 'diff'
  visible?: (mrKey: string) => boolean
  /** The keys of the changes in the order of the Code changes table. Linear follows it, and a change that is not in it goes last. */
  order?: string[]
  /** The flavor of the Diff tab, Linear or Stacked. The rail of the review picks it. */
  view?: 'mr' | 'combined'
  onView?: (v: 'mr' | 'combined') => void
  /** The diff fills the window, and the header, the tabs and the file tree wait at the edges. The review screen owns the choice. */
  expanded?: boolean
  onToggleExpanded?: () => void
}): React.JSX.Element {
  const r = useReview()
  const result = r.data
  // The view, the filters and the layout are kept in the settings file. The ones of a review belong to that review, and the noise level and the layout are the same for every review.
  const scope = reviewScope(r.slug)
  const key = (name: string): string => `${props.mode}.${name}`
  const view: ViewName = props.mode === 'summarised' ? 'summarised' : (props.view ?? 'mr')
  const setView = (v: ViewName): void => {
    if (v !== 'summarised') props.onView?.(v)
  }
  const [level, setLevel] = usePref<LevelName>(GLOBAL, 'noise', (v) => parseChoice(v, ['raw', 'basic', 'strict'], 'strict'))
  const [filter, setFilter] = usePref(scope, key('filter'), (v) => parseText(v, ''))
  const [selected, setSelected] = useState<string | null>(() => nav.current.file)
  // The folder, repo or change request picked in the tree: the panel then shows all its files one after the other. A picked file shows alone.
  const [spanKey, setSpanKey] = useState<string | null>(null)
  const selectFile = (id: string): void => {
    setSpanKey(null)
    setSelected(id)
  }
  useNavField('file', selected, selectFile)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [showGenerated, setShowGenerated] = useState<Set<string>>(new Set())
  const { viewed, setViewed, markSha } = r
  const [noiseOpen, setNoiseOpen] = useState(false)
  const [layout, setLayout] = usePref<LayoutName>(GLOBAL, 'layout', (v) => parseChoice(v, ['inline', 'side', 'full'], 'inline'))
  // How many unchanged lines show around a change in Inline and Split. The choice is the same for every review.
  const [context, setContext] = usePref<ContextSetting>(GLOBAL, 'context', parseContext)
  // Wrap long lines: a line that is wider than the panel continues on the next row, with a marker, so there is no sideways scroll.
  const [compare, setCompare] = usePref<'all' | 'unviewed'>(GLOBAL, 'compare', (v) => parseChoice(v, ['all', 'unviewed'], 'all'))
  const [wrap, setWrap] = usePref(GLOBAL, 'wrap', (v) => parseBool(v, false))
  // Preview has its own setting, so the layout stays as it was for every file that is not Markdown
  const [mdPreview, setMdPreview] = usePref(GLOBAL, 'mdPreview', (v) => parseBool(v, false))
  const [imageView, setImageView] = usePref<ImageView>(GLOBAL, 'imageView', (v) => parseChoice(v, IMAGE_VIEWS, 'side'))
  // The Files, Types and Comments filters narrow the files only when a button is on. With none on, every file shows.
  const toList = (v: Set<string>): string[] => [...v]
  const [statuses, setStatuses] = usePref(scope, key('statuses'), (v) => new Set(parseChoices(v, ['A', 'M', 'D'] as const)), toList)
  const [kinds, setKinds] = usePref(
    scope,
    key('kinds'),
    (v) =>
      new Set(
        parseChoices(
          v,
          FILE_KINDS.map((k) => k.id)
        )
      ),
    toList
  )
  const [hideViewed, setHideViewed] = usePref(scope, key('hideViewed'), (v) => parseBool(v, false))
  const [onlyComments, setOnlyComments] = usePref(scope, key('onlyComments'), (v) => parseBool(v, false))
  // The filters open in a popover under the search line. It closes on a click outside and on Escape.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filterBarRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!filtersOpen) return
    const away = (e: PointerEvent): void => {
      if (!filterBarRef.current?.contains(e.target as Node)) setFiltersOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFiltersOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [filtersOpen])
  // The Comments filter: files with open threads, files with resolved threads, both, or none (no filter)
  const [commentFilter, setCommentFilter] = usePref(
    scope,
    key('commentFilter'),
    (v) => new Set(parseChoices(v, ['open', 'resolved', 'notes'] as const)),
    toList
  )
  // The commit chosen in the open file. It belongs to that file only.
  const [commitSel, setCommitSel] = useState<{ id: string; sha: string } | null>(null)
  const layoutRef = useRef<HTMLDivElement>(null)
  const [areaWidth, setAreaWidth] = useState(0)
  const [rawTreeWidth, setRawTreeWidth] = useState(() => {
    try {
      return parseStoredTreeWidth(localStorage.getItem('codediff:side'))
    } catch {
      return parseStoredTreeWidth(null)
    }
  })
  const [dragging, setDragging] = useState(false)
  const treeWidth = areaWidth > 0 ? clampTreeWidth(rawTreeWidth, areaWidth) : rawTreeWidth
  const treeWidthRef = useRef(treeWidth)
  treeWidthRef.current = treeWidth
  useLayoutEffect(() => {
    const box = layoutRef.current
    if (!box) {
      return
    }
    const measure = (): void => setAreaWidth(box.getBoundingClientRect().width)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const onSplitterPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
  }
  const onSplitterPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const box = layoutRef.current
    if (dragging && box) {
      const rect = box.getBoundingClientRect()
      setRawTreeWidth(treeWidthFromPointer(e.clientX, rect.left, rect.width))
    }
  }
  const onSplitterPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragging) {
      e.currentTarget.releasePointerCapture(e.pointerId)
      setDragging(false)
      save('codediff:side', treeWidthRef.current)
    }
  }
  const onSplitterKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const next = nextTreeWidth(treeWidth, e.key, areaWidth)
      setRawTreeWidth(next)
      save('codediff:side', next)
    }
  }
  const [submitOpen, setSubmitOpen] = useState(false)
  // The place in the left column where the Summarised tab draws its index
  const [indexHost, setIndexHost] = useState<HTMLDivElement | null>(null)

  // Opening the Summarised tab writes the page when it is missing or out of date. A build never does.
  // A failed run is not started again by itself. The reader presses Try again.
  const sec = r.sections
  useEffect(() => {
    if (view === 'summarised' && !sec.pending && !sec.error && !sec.document) void api.sections.start(r.slug)
  }, [view, sec.pending, sec.error, sec.document, r.slug])
  const { visible: mrShown } = props
  const orderKey = props.order?.join('\n') ?? ''
  const mrs = useMemo(() => inOrder(result.mrs, orderKey.split('\n')), [result, orderKey])
  const all = useMemo(
    () => entriesOf({ ...result, mrs }, view).filter((e) => !mrShown || (e.mrKey ? mrShown(e.mrKey) : e.partMrs.some(mrShown))),
    [result, mrs, view, mrShown]
  )
  // A file is noise at a level when it is not binary and has no hunk at that level (file 02 section 2.1).
  const isNoise = (e: Entry): boolean => !e.file.binary && e.file.levels[level].hunks.length === 0
  const shown = useMemo(() => all.filter((e) => !isNoise(e)), [all, level]) // eslint-disable-line react-hooks/exhaustive-deps
  const noise = useMemo(() => all.filter(isNoise), [all, level]) // eslint-disable-line react-hooks/exhaustive-deps
  // The Files and Types filters, Hide viewed and Only files with comments narrow the shown files
  const statusOf = (e: Entry): 'A' | 'M' | 'D' => (e.file.status === 'R' ? 'M' : e.file.status)
  const hasComments = (e: Entry): boolean => {
    const mr = e.mrKey ? r.mrByKey(e.mrKey) : undefined
    const threads = mr ? threadCounts(mr.snapshot.threads, e.file.path, e.file.oldPath).total : 0
    return threads > 0 || (e.mrKey !== null && Object.values(r.drafts).some((d) => d.mr === e.mrKey && d.path === e.file.path))
  }
  /** The open and the resolved threads of a file. */
  const threadsOf = (e: Entry): { open: number; resolved: number } => {
    const mr = e.mrKey ? r.mrByKey(e.mrKey) : undefined
    const c = mr ? threadCounts(mr.snapshot.threads, e.file.path, e.file.oldPath) : { open: 0, total: 0 }
    return { open: c.open, resolved: c.total - c.open }
  }
  const matchesComments = (e: Entry): boolean => {
    // A note lives on the change and never on a file, so only the thread buttons choose files.
    if (!commentFilter.has('open') && !commentFilter.has('resolved')) return true
    const t = threadsOf(e)
    return (commentFilter.has('open') && t.open > 0) || (commentFilter.has('resolved') && t.resolved > 0)
  }
  // Show only is an OR: with both buttons on, a file shows when it is unviewed or has comments.
  const matchesShowOnly = (e: Entry): boolean => {
    if (!hideViewed && !onlyComments) return true
    return (hideViewed && !viewed.has(e.id)) || (onlyComments && hasComments(e))
  }
  const facetted = useMemo(
    () =>
      shown.filter(
        (e) =>
          (statuses.size === 0 || statuses.has(statusOf(e))) &&
          (kinds.size === 0 || kinds.has(fileKind(e.file.path, e.file.binary))) &&
          matchesShowOnly(e) &&
          matchesComments(e)
      ),
    [shown, statuses, kinds, hideViewed, onlyComments, commentFilter, viewed, r.drafts, result] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const conversation = mrs
    .filter((m) => !props.visible || props.visible(m.key))
    .map((m) => ({
      mrKey: m.key,
      label: result.mrs.length > 1 ? labelOf(result, m.key) : null,
      threads: conversationThreads(m.snapshot.threads),
      mrOpen: m.snapshot.info.state === 'opened'
    }))
  const conversationAll = conversation.flatMap((i) => i.threads)
  const conversationThreadList = conversationAll.filter((t) => t.resolvable)
  const threadTotals = shown.reduce(
    (t, e) => {
      const x = threadsOf(e)
      return { open: t.open + x.open, resolved: t.resolved + x.resolved, notes: t.notes }
    },
    {
      open: conversationThreadList.filter((t) => !t.resolved).length,
      resolved: conversationThreadList.filter((t) => t.resolved).length,
      notes: conversationAll.filter((t) => !t.resolvable).length
    }
  )
  const statusCount = (st: 'A' | 'M' | 'D'): number => shown.filter((e) => statusOf(e) === st).length
  // The counts of the Show buttons come from the shown files too.
  const drop = <T,>(set: Set<T>, v: T): Set<T> => new Set([...set].filter((x) => x !== v))
  const STATUS_LABEL = { A: 'New', M: 'Modified', D: 'Deleted' } as const
  const COMMENT_LABEL = { open: 'Open comments', resolved: 'Resolved comments', notes: 'Notes' } as const
  // One chip for each filter that is on. A click on a chip turns that filter off.
  const chips: { id: string; label: string; off: () => void }[] = [
    ...[...statuses].map((st) => ({ id: 'status-' + st, label: STATUS_LABEL[st], off: () => setStatuses((o) => drop(o, st)) })),
    ...[...kinds].map((k) => ({ id: 'kind-' + k, label: FILE_KINDS.find((x) => x.id === k)?.label ?? String(k), off: () => setKinds((o) => drop(o, k)) })),
    ...(hideViewed ? [{ id: 'hide-viewed', label: 'Unviewed', off: () => setHideViewed(false) }] : []),
    ...(onlyComments ? [{ id: 'only-comments', label: 'Commented', off: () => setOnlyComments(false) }] : []),
    ...[...commentFilter].map((c) => ({ id: 'comments-' + c, label: COMMENT_LABEL[c], off: () => setCommentFilter((o) => drop(o, c)) }))
  ]
  const filtersOn = statuses.size > 0 || kinds.size > 0 || commentFilter.size > 0 || hideViewed || onlyComments
  const clearFilters = (): void => {
    setStatuses(new Set())
    setKinds(new Set())
    setCommentFilter(new Set())
    setHideViewed(false)
    setOnlyComments(false)
  }
  const viewedFiles = shown.filter((e) => viewed.has(e.id)).length
  const commentedFiles = shown.filter(hasComments).length
  // The counts of the Types filter come from the shown files, as the counts of the Files filter do. Only the options with files show, and an option that is on stays.
  const kindOptions = useMemo(() => visibleKinds(countKinds(shown.map((e) => ({ path: e.file.path, binary: e.file.binary }))), kinds), [shown, kinds])
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return q ? facetted.filter((e) => e.file.path.toLowerCase().includes(q)) : facetted
  }, [facetted, filter])
  const tree = useMemo(() => buildTree(visible), [visible])

  // Keep the open file when the view changes, else open the first shown file.
  useEffect(() => {
    if (selected && visible.some((e) => e.id === selected)) return
    const path = selected?.split('|').slice(1).join('|')
    setSelected((path && visible.find((e) => e.file.path === path)?.id) ?? visible[0]?.id ?? null)
  }, [visible, selected])

  const current = visible.find((e) => e.id === selected) ?? null
  const commit = commitSel && current && commitSel.id === current.id ? commitSel.sha : null
  const [focusLine, setFocusLine] = useState<number | null>(null)
  // The file that the last jump to a line opened. The count tells two jumps to the same line apart.
  // A line needs its row, so that file shows as lines until the reviewer chooses Preview.
  const [jump, setJump] = useState<{ id: string; count: number } | null>(null)
  const choosePreview = (on: boolean): void => {
    if (on) setJump(null)
    setMdPreview(on)
  }

  // The review chat knows which file the reviewer looks at now.
  useEffect(() => {
    if (!current) return r.setScreen(null)
    r.setScreen({
      path: current.file.path,
      where: current.mrKey ? `change request !${iidOf(current.mrKey)} (${current.repo})` : `the combined view of ${current.repo}`
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id])

  // An Open card: switch to Linear, show the file and scroll to the line. A hidden line switches the noise level to Everything.
  useEffect(() => {
    const n = r.nav
    if (!n || props.mode === 'summarised') return
    setView('mr')
    setFilter('')
    const entry = entriesOf(result, 'mr').find((e) => e.mrKey === n.mr && (e.file.path === n.path || e.file.oldPath === n.path))
    if (!entry) return
    if (n.line !== null && !entry.file.levels[level].hunks.flat().some((l) => l.n === n.line)) setLevel('raw')
    selectFile(entry.id)
    setFocusLine(n.line)
    setJump(n.line === null ? null : { id: entry.id, count: n.nonce })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.nav?.nonce])

  // A Mark viewed card
  useEffect(() => {
    const v = r.viewedRequest
    if (!v) return
    const ids = entriesOf(result, 'mr')
      .filter((e) => e.mrKey === v.mr && (v.paths.includes(e.file.path) || v.paths.includes(e.file.oldPath)))
      .map((e) => e.id)
    setViewed((old) => new Set([...old, ...ids]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.viewedRequest?.nonce])
  // Marks are kept for each commit, so a file with a new commit is no longer viewed, and the commits that were seen stay viewed. The review context says when that happened.
  const [unmarked, setUnmarked] = useState<string | null>(null)
  useEffect(() => {
    if (!r.staleNote) return
    setUnmarked(r.staleNote)
    r.clearStaleNote()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.staleNote])
  useEffect(() => {
    if (!unmarked) return
    const t = setTimeout(() => setUnmarked(null), 10_000)
    return () => clearTimeout(t)
  }, [unmarked])
  const doneCount = shown.filter((e) => viewed.has(e.id)).length
  const draftCount = Object.keys(r.drafts).length
  const canReview = reviewable(result.mrs, r.viewer)

  const toggleViewed = (entries: Entry[], on: boolean): void =>
    setViewed((v) => {
      const n = new Set(v)
      const parts = partsOf(result)
      for (const e of entries) {
        for (const id of linkedViewedIds({ id: e.id, mrKey: e.mrKey, partMrs: e.partMrs, path: e.file.path }, on, parts)) {
          if (on) n.add(id)
          else n.delete(id)
        }
      }
      return n
    })

  // ---- keyboard in the file tree ----
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const spanNode = useMemo(() => {
    const find = (nodes: TreeNode[]): TreeNode | null => {
      for (const n of nodes) {
        if (n.key === spanKey) return n
        const inside = find(n.children)
        if (inside) return inside
      }
      return null
    }
    return spanKey ? find(tree) : null
  }, [tree, spanKey])
  useEffect(() => {
    if (spanKey && !spanNode) setSpanKey(null)
  }, [spanKey, spanNode])
  const spanEntries = useMemo(() => (spanNode ? filesOf(spanNode) : []), [spanNode])
  const openSpan = (n: TreeNode): void => {
    const first = filesOf(n)[0]
    if (!first) return
    setSpanKey(n.key)
    setSelected(first.id)
    document.querySelector('.rightscroll')?.scrollTo({ top: 0 })
  }
  const isOpenNode = (n: TreeNode): boolean => filter.trim() !== '' || !closed.has(n.key) // a typed filter opens every folder
  /** The rows that show now, from top to bottom, with the key of the parent of each. */
  const flat = useMemo(() => {
    const out: { node: TreeNode; parent: string | null }[] = []
    const walk = (nodes: TreeNode[], parent: string | null): void => {
      for (const n of nodes) {
        out.push({ node: n, parent })
        if (n.kind !== 'file' && isOpenNode(n)) walk(n.children, n.key)
      }
    }
    walk(tree, null)
    return out
  }, [tree, closed, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  // The focus follows the open file, so a click, Previous and Next keep it in step
  useEffect(() => {
    const at = flat.find((x) => x.node.entry?.id === selected)
    if (!at) return
    // With a folder or a change request picked, its row keeps the selection and the file at the top of the panel only gets a soft mark.
    if (spanKey) requestAnimationFrame(() => document.querySelector(`[data-treekey="${CSS.escape(at.node.key)}"]`)?.scrollIntoView({ block: 'nearest' }))
    else setFocusKey(at.node.key)
  }, [selected, flat, spanKey])
  const focusRow = (x: { node: TreeNode }): void => {
    setFocusKey(x.node.key)
    if (x.node.kind === 'file' && x.node.entry) selectFile(x.node.entry.id)
    else openSpan(x.node)
    requestAnimationFrame(() => document.querySelector(`[data-treekey="${CSS.escape(x.node.key)}"]`)?.scrollIntoView({ block: 'nearest' }))
  }
  const setOpen = (keys: string[], open: boolean): void =>
    setClosed((c) => {
      const n = new Set(c)
      for (const k of keys) {
        if (open) n.delete(k)
        else n.add(k)
      }
      return n
    })
  /** The keys of a folder and of every folder below it. */
  const foldersBelow = (n: TreeNode): string[] => (n.kind === 'file' ? [] : [n.key, ...n.children.flatMap(foldersBelow)])
  useEffect(() => {
    if (view === 'summarised') return
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (t?.closest('input, textarea, select, [contenteditable], .rightcard, .modal-back, .chatpanel, .aibox, .splitter')) return
      const i = flat.findIndex((x) => x.node.key === focusKey)
      const here = i < 0 ? null : flat[i]
      let handled = true
      if (e.key === 'ArrowDown') {
        const next = flat[Math.min(flat.length - 1, i + 1)]
        if (next) focusRow(next)
      } else if (e.key === 'ArrowUp') {
        const prev = flat[Math.max(0, i < 0 ? 0 : i - 1)]
        if (prev) focusRow(prev)
      } else if (e.key === 'ArrowLeft' && here) {
        if (here.node.kind !== 'file' && isOpenNode(here.node) && filter.trim() === '') setOpen([here.node.key], false)
        else if (here.parent) {
          const parent = flat.find((x) => x.node.key === here.parent)
          if (parent) focusRow(parent)
        }
      } else if (e.key === 'ArrowRight' && here && here.node.kind !== 'file') {
        if (!isOpenNode(here.node)) setOpen([here.node.key], true)
        else if (here.node.children[0]) focusRow({ node: here.node.children[0] })
      } else if (e.key === '*' && here) {
        // everything below the focused node opens
        setOpen(foldersBelow(here.node), true)
      } else if (e.key === ' ' && here && !t?.closest('button, a, [role="button"]')) {
        // Space marks the focused file, or every file below the focused folder, as viewed. It takes the marks away when all of them are viewed already.
        const entries = filesOf(here.node)
        if (entries.length > 0) toggleViewed(entries, !entries.every((x) => viewed.has(x.id)))
      } else handled = false
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [flat, focusKey, filter, view]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleNode = (key: string): void => setClosed((c) => (c.has(key) ? new Set([...c].filter((k) => k !== key)) : new Set(c).add(key)))

  const row = (n: TreeNode, depth: number): React.ReactNode => {
    const entries = filesOf(n)
    const add = entries.reduce((s, e) => s + e.file.levels[level].add, 0)
    const del = entries.reduce((s, e) => s + e.file.levels[level].del, 0)
    const allViewed = entries.length > 0 && entries.every((e) => viewed.has(e.id))
    const someViewed = entries.some((e) => viewed.has(e.id))
    const isOpen = isOpenNode(n)
    const pad = { '--depth': depth } as React.CSSProperties
    if (n.kind === 'file' && n.entry) {
      const f = n.entry.file
      const mr = n.entry.mrKey ? r.mrByKey(n.entry.mrKey) : undefined
      const tc = mr ? threadCounts(mr.snapshot.threads, f.path, f.oldPath) : { open: 0, total: 0 }
      const drafts = n.entry.mrKey ? Object.values(r.drafts).filter((d) => d.mr === n.entry!.mrKey && d.path === f.path).length : 0
      return (
        <li key={n.key}>
          <div
            className={`trow file ${n.entry.id === selected ? (spanKey ? 'soft' : 'current') : ''} ${viewed.has(n.entry.id) ? 'viewed' : ''}`}
            data-treekey={n.key}
            style={pad}
            title={n.tip}
            onClick={() => selectFile(n.entry!.id)}
            data-testid={`file-${f.path}`}
          >
            <input
              type="checkbox"
              title="Viewed"
              checked={viewed.has(n.entry.id)}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => toggleViewed([n.entry!], e.target.checked)}
            />
            <span className={`badge ${f.status}`} title={STATUS_WORD[f.status]}>
              {f.status}
            </span>
            <span className="tname" title={nameTip(n)}>
              {n.name}
            </span>
            <StackBadge touchedBy={n.entry.touchedBy} />
            {tc.total > 0 && (
              <span className={`chip ${tc.open > 0 ? 'openchip' : 'resolved'}`} title={`${tc.open} open of ${tc.total} thread(s)`} data-testid="thread-chip">
                💬 {tc.open}/{tc.total}
              </span>
            )}
            {drafts > 0 && (
              <span className="chip draftchip" title="Your drafts, not posted yet">
                {drafts}
              </span>
            )}
            <span className="counts">
              <span className="plus">+{f.levels[level].add}</span> <span className="minus">−{f.levels[level].del}</span>
            </span>
          </div>
        </li>
      )
    }
    const talk = n.kind === 'group' ? conversationThreads(r.mrByKey(n.key.slice(2))?.snapshot.threads ?? []).filter((t) => t.resolvable) : []
    const talkOpen = talk.filter((t) => !t.resolved).length
    return (
      <li key={n.key}>
        <div
          className={`trow ${n.kind} ${focusKey === n.key ? 'focused' : ''}`}
          data-treekey={n.key}
          style={pad}
          title={n.tip}
          onClick={() => {
            setFocusKey(n.key)
            openSpan(n)
          }}
          onDoubleClick={() => toggleNode(n.key)}
        >
          <input
            type="checkbox"
            title="Mark everything here as viewed"
            checked={allViewed}
            ref={(el) => {
              if (el) el.indeterminate = !allViewed && someViewed
            }}
            onChange={(e) => toggleViewed(entries, e.target.checked)}
            onDoubleClick={(e) => e.stopPropagation()}
          />
          <button className="chev" aria-label={isOpen ? 'Fold' : 'Open'} onClick={() => toggleNode(n.key)} onDoubleClick={(e) => e.stopPropagation()}>
            {isOpen ? '▾' : '▸'}
          </button>
          <span className={`tname ${n.kind === 'group' ? 'mono lead' : ''}`} title={nameTip(n)}>
            {n.name}
          </span>
          {n.chip && <span className="statechip small">{n.chip}</span>}
          {talk.length > 0 && (
            <span
              className={`chip ${talkOpen > 0 ? 'openchip' : 'resolved'}`}
              title={`${talkOpen} open of ${talk.length} thread(s) on the change request`}
              data-testid="conversation-chip"
            >
              💬 {talkOpen}/{talk.length}
            </span>
          )}
          <span className="counts">
            <span className="plus">+{add}</span> <span className="minus">−{del}</span>
          </span>
          <span className="count" title={`${entries.length} file(s)`}>
            <svg viewBox="0 0 12 14" width="9" height="10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
              <path d="M2 1h5l3 3v9H2z" />
              <path d="M7 1v3h3" />
            </svg>
            {entries.length}
          </span>
        </div>
        {isOpen && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    )
  }

  // The files in the order of the tree, which is the order the reviewer sees: folders first, each folder from top to bottom.
  const orderedFiles = useMemo(() => {
    const out: { entry: Entry; ancestors: string[] }[] = []
    const walk = (nodes: TreeNode[], up: string[]): void => {
      for (const n of nodes) {
        if (n.kind === 'file' && n.entry) out.push({ entry: n.entry, ancestors: up })
        else walk(n.children, [...up, n.key])
      }
    }
    walk(tree, [])
    return out
  }, [tree])
  /** Open a file by its place in the tree order, and unfold the folders around it. */
  const goTo = useCallback(
    (to: { entry: Entry; ancestors: string[] } | undefined) => {
      if (!to) return
      setClosed((c) => (to.ancestors.some((k) => c.has(k)) ? new Set([...c].filter((k) => !to.ancestors.includes(k))) : c))
      if (spanKey && spanEntries.some((e) => e.id === to.entry.id)) {
        document.querySelector(`[data-entry="${CSS.escape(to.entry.id)}"]`)?.scrollIntoView({ block: 'start' })
      } else selectFile(to.entry.id)
    },
    [setClosed, spanKey, spanEntries]
  )
  const move = useCallback(
    (delta: number) => {
      const i = orderedFiles.findIndex((x) => x.entry.id === selected)
      goTo(orderedFiles[Math.min(orderedFiles.length - 1, Math.max(0, (i < 0 ? 0 : i) + delta))])
    },
    [orderedFiles, selected, goTo]
  )
  // Ctrl+F or Cmd+F opens the find bar of the file panel. The text is marked in the code of the open file.
  const [finding, setFinding] = useState(0) // 0 is closed, and each press of the key raises it, so the input takes the focus again
  const findRoot = useCallback(() => document.querySelector<HTMLElement>('.rightscroll'), [])
  useEffect(() => {
    if (view === 'summarised') return
    const on = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFinding((n) => n + 1)
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [view])
  // With many files in the panel, the file at the top is the open one: the tree, the chat and the v key follow it.
  useEffect(() => {
    const box = document.querySelector('.rightscroll')
    if (!spanKey || !box) return
    let frame = 0
    const on = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const top = box.getBoundingClientRect().top
        let anchor: string | null = null
        for (const el of box.querySelectorAll<HTMLElement>('[data-entry]')) {
          if (el.getBoundingClientRect().top > top + 4) break
          anchor = el.dataset.entry ?? null
        }
        if (anchor) setSelected(anchor)
      })
    }
    box.addEventListener('scroll', on)
    return () => {
      cancelAnimationFrame(frame)
      box.removeEventListener('scroll', on)
    }
  }, [spanKey])
  // The e key expands the diff and puts it back. It works in both views of the tab, and never while the reader types.
  const toggleExpanded = props.onToggleExpanded
  useEffect(() => {
    if (!toggleExpanded) return
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (e.key !== 'e' || e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [contenteditable]')) return
      toggleExpanded()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [toggleExpanded])
  const [scrollBox, setScrollBox] = useState<HTMLDivElement | null>(null)
  /** Scroll to the next or the previous comment card in the open file. */
  const walk = useCallback((dir: 1 | -1) => {
    const box = document.querySelector('.rightscroll')
    if (!box) return
    const top = box.getBoundingClientRect().top
    const cards = [...box.querySelectorAll('.thread, .draft')].map((el) => ({ el, y: el.getBoundingClientRect().top - top }))
    const pick = dir > 0 ? cards.find((c) => c.y > 60) : [...cards].reverse().find((c) => c.y < -10)
    pick?.el.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [])
  // Ctrl+Down and Ctrl+Up go to the next and the prior comment. Nothing else uses them, and a text box keeps them for its caret.
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (view === 'summarised' || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
      if (t?.closest('input, textarea, select, [contenteditable]')) return
      e.preventDefault()
      walk(e.key === 'ArrowDown' ? 1 : -1)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [walk, view])
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (view === 'summarised' || e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'p') move(-1)
      else if (e.key === 'n') move(1)
      else if (e.key === 'v' && current && commit) {
        // With a commit chosen, v marks that commit only, and stays on it
        setViewed((o) => new Set(o).add(commitKey(current.file.path, markSha(current.mrKey ?? '', current.file.path, commit))))
      } else if (e.key === 'V' && current && commit) {
        setViewed((o) => new Set([...o].filter((k) => k !== commitKey(current.file.path, markSha(current.mrKey ?? '', current.file.path, commit)))))
      } else if (e.key === 'v' && current) {
        // v marks the open file as viewed and goes to the next file. Shift+V takes the mark away and stays on the file.
        const i = orderedFiles.findIndex((x) => x.entry.id === current.id)
        toggleViewed([current], true)
        goTo(orderedFiles[i + 1])
      } else if (e.key === 'V' && current) toggleViewed([current], false)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [move, walk, goTo, orderedFiles, current, viewed, commit, view]) // eslint-disable-line react-hooks/exhaustive-deps

  const threadItems = (
    view === 'combined'
      ? spanNode?.kind === 'repo' || spanNode?.kind === 'group'
        ? conversation
        : []
      : spanNode?.kind === 'group'
        ? conversation.filter((i) => i.mrKey === spanNode.key.slice(2))
        : []
  ).map((i) => ({
    ...i,
    threads: i.threads.filter((t) => commentFilter.size === 0 || commentFilter.has(commentKindOf(t)))
  }))
  const noiseGroup = (
    <div className="fgroup" role="group" aria-label="Changes">
      <span className="glabel">Changes</span>
      <span className="seg">
        {NOISE.map((n) => (
          <button key={n.id} className={level === n.id ? 'on' : ''} title={n.hint} onClick={() => setLevel(n.id)}>
            {n.label}
          </button>
        ))}
      </span>
    </div>
  )
  // Diff view and the lines of context are in the header of each file, because they depend on its type.
  const layoutGroup = (
    <div className="fgroup" role="group" aria-label="View">
      {toggleExpanded && (
        <button
          className={props.expanded ? 'ctxbtn expandbtn on' : 'ctxbtn expandbtn'}
          data-testid="expand-toggle"
          aria-pressed={props.expanded === true}
          title={
            props.expanded
              ? 'Show the header, the tabs and the file tree again (e)'
              : 'Make the diff fill the window. The header, the tabs and the file tree wait at the edges until you point at them (e)'
          }
          onClick={toggleExpanded}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {props.expanded ? (
              <path d="M13 6.5H9.5V3M9.5 6.5L14 2M3 9.5h3.5V13M6.5 9.5L2 14" />
            ) : (
              <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
            )}
          </svg>
          {props.expanded ? 'Restore' : 'Expand'}
        </button>
      )}
    </div>
  )
  const compareGroup = (
    <div className="fgroup" role="group" aria-label="Compare">
      <span className="glabel">Compare</span>
      <span className="seg toggles">
        <button
          className={compare === 'all' ? 'on' : ''}
          aria-pressed={compare === 'all'}
          data-testid="compare-all"
          title="Each file shows the whole change against the target branch, with the commits you viewed included"
          onClick={() => setCompare('all')}
        >
          Whole change
        </button>
        <button
          className={compare === 'unviewed' ? 'on' : ''}
          aria-pressed={compare === 'unviewed'}
          data-testid="compare-unviewed"
          title="Each file shows only what changed after the commits you viewed"
          onClick={() => setCompare('unviewed')}
        >
          Since viewed
        </button>
      </span>
    </div>
  )
  return (
    <div className="difftab" data-testid="diff-tab">
      <div ref={layoutRef} className={dragging ? 'difflayout dragging' : 'difflayout'} style={{ '--tree-width': `${treeWidth}px` } as React.CSSProperties}>
        <aside
          className="filetree"
          hidden={view === 'summarised' && !r.sections.document}
          aria-label={view === 'summarised' ? 'The sections of the page' : undefined}
        >
          {view === 'summarised' ? (
            <div ref={setIndexHost} className="indexhost" />
          ) : (
            <>
              <div className="filterbar" ref={filterBarRef}>
                <div className="filterline">
                  <input aria-label="Filter files" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
                  <button
                    className={filtersOpen || chips.length > 0 ? 'filterbtn on' : 'filterbtn'}
                    data-testid="filters-toggle"
                    aria-expanded={filtersOpen}
                    aria-haspopup="dialog"
                    title={filtersOpen ? 'Close the filters' : 'Filter the files by status, type, viewed state and comments'}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                  >
                    Filter
                    {chips.length > 0 && (
                      <span className="filtercount" data-testid="filters-active" title="Filters that are on">
                        {chips.length}
                      </span>
                    )}
                  </button>
                </div>
                {filtersOpen && (
                  <div className="filefilters" role="dialog" aria-label="Filters">
                    <div className="fgroup" role="group" aria-label="Status">
                      <span className="glabel">Status</span>
                      <span className="seg toggles">
                        {(
                          [
                            ['A', 'New'],
                            ['M', 'Modified'],
                            ['D', 'Deleted']
                          ] as const
                        ).map(([st, label]) => (
                          <button
                            key={st}
                            className={statuses.has(st) ? 'on' : ''}
                            aria-pressed={statuses.has(st)}
                            data-testid={'status-' + st}
                            onClick={() => setStatuses((o) => (o.has(st) ? new Set([...o].filter((x) => x !== st)) : new Set(o).add(st)))}
                          >
                            {label} <small>{statusCount(st)}</small>
                          </button>
                        ))}
                      </span>
                    </div>
                    {kindOptions.length > 0 && (
                      <div className="fgroup" role="group" aria-label="Type">
                        <span className="glabel">Type</span>
                        <span className="seg toggles">
                          {kindOptions.map((k) => (
                            <button
                              key={k.id}
                              className={kinds.has(k.id) ? 'on' : ''}
                              aria-pressed={kinds.has(k.id)}
                              data-testid={'kind-' + k.id}
                              onClick={() => setKinds((o) => (o.has(k.id) ? new Set([...o].filter((x) => x !== k.id)) : new Set(o).add(k.id)))}
                            >
                              {k.label} <small>{k.count}</small>
                            </button>
                          ))}
                        </span>
                      </div>
                    )}
                    <div className="fgroup" role="group" aria-label="Show only">
                      <span className="glabel">Show only</span>
                      <span className="seg toggles">
                        <button
                          className={hideViewed ? 'on' : ''}
                          aria-pressed={hideViewed}
                          data-testid="hide-viewed"
                          title="Show only the files that you did not mark as viewed yet"
                          onClick={() => setHideViewed(!hideViewed)}
                        >
                          Unviewed <small>{shown.length - viewedFiles}</small>
                        </button>
                        <button
                          className={onlyComments ? 'on' : ''}
                          aria-pressed={onlyComments}
                          data-testid="only-comments"
                          title="Show only the files that have comments or drafts"
                          onClick={() => setOnlyComments(!onlyComments)}
                        >
                          Commented <small>{commentedFiles}</small>
                        </button>
                      </span>
                    </div>
                    <div className="fgroup" role="group" aria-label="Comments">
                      <span className="glabel">Comments</span>
                      <span className="seg toggles">
                        {(
                          [
                            ['open', 'Open'],
                            ['resolved', 'Resolved'],
                            ['notes', 'Notes']
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            className={commentFilter.has(id) ? 'on' : ''}
                            aria-pressed={commentFilter.has(id)}
                            data-testid={'comments-' + id}
                            title={
                              id === 'open'
                                ? 'Files and threads with open comments'
                                : id === 'resolved'
                                  ? 'Files and threads with resolved comments'
                                  : 'Notes: plain comments on the change itself, which are not threads and cannot be resolved'
                            }
                            onClick={() => setCommentFilter((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set(o).add(id)))}
                          >
                            {label} <small>{threadTotals[id]}</small>
                          </button>
                        ))}
                      </span>
                    </div>
                    {noiseGroup}
                  </div>
                )}
              </div>
              {(chips.length > 0 || filter.trim() !== '') && (
                <div className="filterchips" data-testid="filter-chips">
                  <span className="muted filtercount-text" data-testid="filter-result">
                    {visible.length} of {shown.length} files
                  </span>
                  {chips.map((c) => (
                    <button key={c.id} className="chip" data-testid={'chip-' + c.id} title={`Turn off ${c.label}`} onClick={c.off}>
                      {c.label} <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  {filtersOn && (
                    <button className="link" data-testid="clear-filters" title="Turn every filter off" onClick={clearFilters}>
                      Clear filters
                    </button>
                  )}
                </div>
              )}
              <ul className="tree" data-testid="tree">
                {tree.map((n) => row(n, 0))}
              </ul>
              {noise.length > 0 && (
                <div className="noiseblock">
                  <button className="link" onClick={() => setNoiseOpen((o) => !o)}>
                    {noise.length} {noise.length === 1 ? 'file' : 'files'} hidden: noise only at this level
                  </button>
                  {noiseOpen && (
                    <ul>
                      {noise.map((e) => (
                        <li key={e.id} className="muted" title={e.file.path}>
                          {e.file.path}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="progress treefoot" title={`${doneCount} of ${shown.length} files viewed`}>
                <div className="bar6">
                  <div style={{ width: `${shown.length ? Math.round((doneCount / shown.length) * 100) : 0}%` }} />
                </div>
                <span className="muted">
                  {doneCount} of {shown.length} viewed
                </span>
              </div>
            </>
          )}
        </aside>

        {!(view === 'summarised' && !r.sections.document) && (
          <div
            className="splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label={view === 'summarised' ? 'Resize the index' : 'Resize the file tree'}
            aria-valuenow={treeWidth}
            aria-valuemin={200}
            aria-valuemax={Math.max(200, Math.floor(areaWidth * 0.6))}
            tabIndex={0}
            onPointerDown={onSplitterPointerDown}
            onPointerMove={onSplitterPointerMove}
            onPointerUp={onSplitterPointerUp}
            onPointerCancel={onSplitterPointerUp}
            onKeyDown={onSplitterKeyDown}
          />
        )}

        <section className="rightcard">
          <div className="diffbar" data-testid="review-bar">
            {view !== 'summarised' && compareGroup}
            {view !== 'summarised' && <span className="barsep" aria-hidden="true" />}
            {view !== 'summarised' && layoutGroup}
            <span className="muted small grow barnote" title={unmarked ?? undefined} data-testid="review-bar-text">
              {unmarked ?? (draftCount > 0 ? `${draftCount} ${draftCount === 1 ? 'draft' : 'drafts'} not posted yet. Post or delete each one.` : '')}
            </span>
            <span className="barsep" aria-hidden="true" />
            <button data-testid="prev-file" title="Previous file (p)" disabled={visible.length < 2 || view === 'summarised'} onClick={() => move(-1)}>
              Previous
            </button>
            <button data-testid="next-file" title="Next file (n)" disabled={visible.length < 2 || view === 'summarised'} onClick={() => move(1)}>
              Next
            </button>
            <span className="barsep" aria-hidden="true" />
            <button data-testid="prev-comment" title="Previous comment (Ctrl+Up)" onClick={() => walk(-1)}>
              ↑ Comment
            </button>
            <button data-testid="next-comment" title="Next comment (Ctrl+Down)" onClick={() => walk(1)}>
              ↓ Comment
            </button>
            <span className="barsep" aria-hidden="true" />
            <button
              className="primary"
              data-testid="open-submit"
              disabled={canReview.length === 0}
              title={canReview.length === 0 ? 'No open change by someone else' : undefined}
              onClick={() => setSubmitOpen(true)}
            >
              Submit review
            </button>
          </div>
          {finding > 0 && view !== 'summarised' && <FindBar root={findRoot} focusToken={finding} onClose={() => setFinding(0)} />}
          <div className="scrollarea">
            <div className="rightscroll" ref={setScrollBox}>
              {view === 'summarised' ? (
                r.sections.document ? (
                  <SectionsView doc={r.sections.document} level="strict" indexHost={indexHost} onOpen={r.requestOpen} />
                ) : (
                  <SectionsStatus state={r.sections} />
                )
              ) : (
                <div className="filepanel">
                  <ConversationBox open items={threadItems} />
                  {threadItems.some((t) => t.threads.length > 0) && spanEntries.length > 0 && <div className="filesplit" />}
                  {spanNode && spanEntries.length > 0 ? (
                    spanEntries.map((e, i) => (
                      <LazyFile
                        key={e.id}
                        id={e.id}
                        estimate={e.file.levels[level].hunks.flat().length * 20 + 80}
                        first={i === 0 && !threadItems.some((t) => t.threads.length > 0)}
                      >
                        <FileBody
                          entry={e}
                          level={level}
                          generatedShown={showGenerated.has(e.id)}
                          onShowGenerated={() => setShowGenerated((s) => new Set(s).add(e.id))}
                          viewed={viewed.has(e.id)}
                          onViewed={(on) => toggleViewed([e], on)}
                          focusLine={e.id === current?.id ? focusLine : null}
                          jump={jump?.id === e.id ? jump.count : null}
                          layout={layout}
                          onLayout={setLayout}
                          imageView={imageView}
                          onImageView={setImageView}
                          mdPreview={mdPreview}
                          onMdPreview={choosePreview}
                          wrap={wrap}
                          onWrap={setWrap}
                          context={context}
                          onContext={setContext}
                          commentFilter={commentFilter}
                          commit={commitSel?.id === e.id ? commitSel.sha : null}
                          unviewedOnly={compare === 'unviewed'}
                          onCommit={(sha) => setCommitSel(sha ? { id: e.id, sha } : null)}
                        />
                      </LazyFile>
                    ))
                  ) : current ? (
                    <FileBody
                      key={current.id}
                      entry={current}
                      level={level}
                      generatedShown={showGenerated.has(current.id)}
                      onShowGenerated={() => setShowGenerated((s) => new Set(s).add(current.id))}
                      viewed={viewed.has(current.id)}
                      onViewed={(on) => toggleViewed([current], on)}
                      focusLine={focusLine}
                      jump={jump?.id === current.id ? jump.count : null}
                      layout={layout}
                      onLayout={setLayout}
                      imageView={imageView}
                      onImageView={setImageView}
                      mdPreview={mdPreview}
                      onMdPreview={choosePreview}
                      wrap={wrap}
                      onWrap={setWrap}
                      context={context}
                      onContext={setContext}
                      commentFilter={commentFilter}
                      commit={commit}
                      unviewedOnly={compare === 'unviewed'}
                      onCommit={(sha) => setCommitSel(sha && current ? { id: current.id, sha } : null)}
                    />
                  ) : (
                    <p className="muted center" data-testid="no-files">
                      {all.length === 0 ? 'No changed files.' : 'No file to show at this noise level.'}
                    </p>
                  )}
                </div>
              )}
            </div>
            {scrollBox && view !== 'summarised' && <ChangeMap box={scrollBox} />}
          </div>
        </section>
      </div>
      {submitOpen && <SubmitDialog mrs={canReview} onClose={() => setSubmitOpen(false)} />}
    </div>
  )
}

/** Where a comment on a line goes. */
interface Target {
  mr: string
  path: string | null
  oldPath: string | null
  oldLine: number | null
  newLine: number | null
  diffRefs: DiffRefs
}

/** One file of a long list. It shows its diff only while it is near the window, so a big folder does not draw every file at once. */
function LazyFile(props: { id: string; estimate: number; first: boolean; children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const height = useRef(props.estimate)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver(
      ([hit]) => {
        if (!hit.isIntersecting) height.current = el.offsetHeight
        setNear(hit.isIntersecting)
      },
      { root: el.closest('.rightscroll'), rootMargin: '1200px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <>
      {!props.first && <div className="filesplit" />}
      <div ref={box} className="spanfile" data-entry={props.id} style={near ? undefined : { minHeight: height.current }}>
        {near && props.children}
      </div>
    </>
  )
}

function FileBody(props: {
  entry: Entry
  level: LevelName
  generatedShown: boolean
  onShowGenerated: () => void
  viewed: boolean
  onViewed: (on: boolean) => void
  focusLine: number | null
  /** Set when a jump to a line opened this file. A line needs its row, so the file shows as lines. */
  jump: number | null
  /** Markdown files show rendered. */
  mdPreview: boolean
  onMdPreview(on: boolean): void
  /** How the file shows. Each file header has the choices that fit the type of the file. */
  layout: LayoutName
  onLayout(l: LayoutName): void
  /** How a changed picture shows. */
  imageView: ImageView
  onImageView(v: ImageView): void
  /** Long lines wrap onto the next row, and a marker shows on each wrapped row. */
  wrap: boolean
  onWrap(w: boolean): void
  context: ContextSetting
  onContext(c: ContextSetting): void
  /** Which threads show: open ones, resolved ones, or all when it is empty. */
  commentFilter: Set<CommentKind>
  /** The commit whose change to the file is shown, or null for HEAD. */
  commit: string | null
  onCommit(sha: string | null): void
  /** Compare unviewed: with some commits viewed, show only what the commits after them changed. */
  unviewedOnly: boolean
}): React.JSX.Element {
  const r = useReview()
  const { entry, level } = props
  const [commits, setCommits] = useState<CommitInfo[]>([])
  const { commit, onCommit: setCommit } = props // null is HEAD, the whole change
  const [atCommit, setAtCommit] = useState<{ sha: string; file: FileObject | null; error: string | null } | null>(null)
  useEffect(() => {
    if (!entry.mrKey) return
    let live = true
    void api.commits
      .list({ slug: r.slug, mr: entry.mrKey, path: entry.file.path, oldPath: entry.file.oldPath })
      .then((res) => live && setCommits(res.ok ? res.value : []))
    return () => {
      live = false
    }
  }, [entry.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!commit || !entry.mrKey) return
    let live = true
    void api.commits.file({ slug: r.slug, mr: entry.mrKey, path: entry.file.path, oldPath: entry.file.oldPath, sha: commit }).then((res) => {
      if (live) setAtCommit({ sha: commit, file: res.ok ? res.value : null, error: res.ok ? null : res.error })
    })
    return () => {
      live = false
    }
  }, [commit]) // eslint-disable-line react-hooks/exhaustive-deps
  const commitReady = commit !== null && atCommit?.sha === commit && atCommit.file !== null
  // Compare unviewed: the viewed commits at the start are left out, and the file shows what the commits after them changed.
  // This needs a viewed commit before the first unviewed one. With none viewed, or all of them, the whole change shows.
  const since = useMemo(() => {
    if (!props.unviewedOnly || commit !== null || props.viewed || !entry.mrKey || commits.length < 2) return null
    const first = commits.findIndex((c) => !r.viewed.has(commitKey(entry.file.path, c.mark ?? c.sha)))
    return first > 0 ? { from: commits[first - 1].sha, to: commits[commits.length - 1].sha, count: commits.length - first } : null
  }, [props.unviewedOnly, commit, props.viewed, entry.mrKey, entry.file.path, commits, r.viewed])
  const [sinceFile, setSinceFile] = useState<{ key: string; file: FileObject | null } | null>(null)
  const sinceKey = since ? `${entry.id}|${since.from}|${since.to}` : ''
  useEffect(() => {
    if (!since || !entry.mrKey) return
    let live = true
    void api.commits
      .file({ slug: r.slug, mr: entry.mrKey, path: entry.file.path, oldPath: entry.file.oldPath, sha: since.to, from: since.from })
      .then((res) => {
        if (live) setSinceFile({ key: sinceKey, file: res.ok ? res.value : null })
      })
    return () => {
      live = false
    }
  }, [sinceKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const sinceReady = since !== null && sinceFile?.key === sinceKey && sinceFile.file !== null
  // The lines of a partial diff are not the lines of HEAD, where comments go
  const partial = commit !== null || sinceReady
  // The file as the chosen commit changed it, the unviewed commits changed it, or the whole change at HEAD
  const file = commitReady ? atCommit.file! : sinceReady ? sinceFile.file! : entry.file
  const lv = file.levels[level]
  // The characters that really changed in a removed line and the added line that replaces it, found for each pair of a run
  const intraMap = useMemo(() => intraMapOf(lv.hunks), [lv])
  // The colours of the code come from the whole old and new file, in a worker, so the first render is plain text
  const hl = useFileHighlight(file, lv)
  /** The text of a line, with its syntax colours and the changed characters of a modified line marked. */
  const codeOf = (l: LineObj): React.ReactNode => <Code text={l.x} tokens={hl.line(l)} segs={intraMap.get(l)} />
  // A commit is viewed by its own mark, or because HEAD is: marking HEAD flags every commit before it
  const commitMark = (c: CommitInfo): string => commitKey(entry.file.path, c.mark ?? c.sha)
  const commitViewed = (c: CommitInfo): boolean => props.viewed || r.viewed.has(commitMark(c))
  const toggleCommitViewed = (c: CommitInfo, on: boolean): void =>
    r.setViewed((v) => {
      const n = new Set(v)
      if (on) n.add(commitMark(c))
      else n.delete(commitMark(c))
      return n
    })
  /** The name of a commit for the reader: the short hash, or "uncommitted" for the work that is not committed yet. */
  const commitName = (sha: string): string => {
    const c = commits.find((x) => x.sha === sha)
    return c?.uncommitted ? 'uncommitted' : sha.slice(0, 7)
  }
  const [formAt, setFormAt] = useState<string | null>(null)
  const [chatAt, setChatAt] = useState<string | null>(null) // one line chat is open at a time
  const [shownRemoved, setShownRemoved] = useState<ReadonlySet<string>>(new Set()) // the Final view folds the removed lines

  // The preview of the new Markdown file. A stacked file keeps its lines, because its threads are found line by line.
  const canPreview = !!entry.mrKey && isMarkdownPath(file.path) && !file.binary && file.status !== 'D' && !!file.lines
  const previewing = canPreview && props.mdPreview && props.jump === null

  // An Open card with a line: scroll to it and flash it.
  useEffect(() => {
    if (props.focusLine === null) return
    const row = document.querySelector(`tr[data-new-line="${props.focusLine}"]`)
    row?.scrollIntoView({ block: 'center' })
    row?.classList.add('flash')
    const t = setTimeout(() => row?.classList.remove('flash'), 1500)
    return () => clearTimeout(t)
  }, [props.focusLine, props.entry.id, props.jump])
  const [chosen, setChosen] = useState<string>('')

  /** The target of a line (file 03 section 10.1), or null when the line takes no comment, or 'choose' in Combined with no owner. */
  const targetOf = (l: LineObj): Target | null | 'choose' => {
    const own = (key: string): { mr: NonNullable<ReturnType<typeof r.mrByKey>>; path: string; oldPath: string } | null => {
      const mr = r.mrByKey(key)
      if (!mr) return null
      const f = mr.files.find((x) => x.path === file.path || x.oldPath === file.oldPath)
      return { mr, path: f?.path ?? file.path, oldPath: f?.oldPath ?? file.oldPath }
    }
    if (entry.mrKey) {
      const o = own(entry.mrKey)
      if (!o || o.mr.snapshot.info.state !== 'opened') return null // a merged change takes no comment
      return {
        mr: entry.mrKey,
        path: file.path,
        oldPath: file.oldPath,
        oldLine: l.t === '+' ? null : l.o,
        newLine: l.t === '-' ? null : l.n,
        diffRefs: o.mr.snapshot.info.diffRefs
      }
    }
    if (l.target) {
      const o = own(l.target.mr)
      if (!o || o.mr.snapshot.info.state !== 'opened') return null
      return { mr: l.target.mr, path: o.path, oldPath: o.oldPath, oldLine: l.target.o, newLine: l.target.n, diffRefs: o.mr.snapshot.info.diffRefs }
    }
    return entry.partMrs.some((k) => r.mrByKey(k)?.snapshot.info.state === 'opened') ? 'choose' : null
  }

  /** Where the threads of a line are looked up, for any state of the change. */
  const shownTarget = (l: LineObj): { mr: string; path: string | null; oldPath: string | null; oldLine: number | null; newLine: number | null } | null => {
    if (entry.mrKey) return { mr: entry.mrKey, path: file.path, oldPath: file.oldPath, oldLine: l.t === '+' ? null : l.o, newLine: l.t === '-' ? null : l.n }
    if (!l.target) return null
    const m = r.mrByKey(l.target.mr)
    const f = m?.files.find((x) => x.path === file.path || x.oldPath === file.oldPath)
    return { mr: l.target.mr, path: f?.path ?? file.path, oldPath: f?.oldPath ?? file.oldPath, oldLine: l.target.o, newLine: l.target.n }
  }

  const openMrsOfPart = entry.partMrs.filter((k) => r.mrByKey(k)?.snapshot.info.state === 'opened')

  const post = async (t: Target, body: string): Promise<string | null> => {
    const c: PendingComment = {
      id: newCommentId(),
      mr: t.mr,
      diffRefs: t.diffRefs,
      path: t.path,
      oldPath: t.oldPath,
      oldLine: t.oldLine,
      newLine: t.newLine,
      body,
      view: entry.mrKey ? 'mr' : 'combined'
    }
    const err = await r.post(c, false)
    if (!err) setFormAt(null)
    return err
  }

  const threadShown = (t: { resolvable: boolean; resolved: boolean }): boolean => props.commentFilter.size === 0 || props.commentFilter.has(commentKindOf(t))
  const visibleThreads = (mrKey: string, path: string, oldPath: string, line: { o: number | null; n: number | null }): ReturnType<typeof threadsAtLine> => {
    const m = r.mrByKey(mrKey)
    return m ? threadsAtLine(m.snapshot.threads, path, oldPath, line).filter(threadShown) : []
  }

  // Threads on lines that the noise level hides, and threads on the whole file (file 02 section 8.1).
  const mr = entry.mrKey ? r.mrByKey(entry.mrKey) : undefined
  // The hunks of the Inline and Split layouts, with the lines of context that the reviewer chose
  const hunks = useMemo(() => withContext(lv.hunks, file.lines, props.context), [lv, file.lines, props.context])
  // The Final view draws every line of the new file, so a thread on any of them has its place and is not listed again at the top
  const shownLines = useMemo(() => {
    if (previewing) return []
    return props.layout === 'full' && file.lines ? file.lines.map((x, i): LineObj => ({ t: ' ', o: null, n: i + 1, x })) : hunks.flat()
  }, [previewing, props.layout, file.lines, hunks])
  const fileThreadsAll = mr ? mr.snapshot.threads.filter((t) => threadOnFile(t, file.path, file.oldPath)) : []
  const hidden = fileThreadsAll.filter((t) => !shownLines.some((l) => positionMatchesLine(t.position!, l)) && threadShown(t))
  const wholeFile = mr ? fileThreads(mr.snapshot.threads, file.path).filter(threadShown) : []
  const wholeFileDrafts = entry.mrKey ? Object.values(r.drafts).filter((d) => isFileDraft(d, entry.mrKey!, file.path)) : []

  const lineDrafts = previewing
    ? Object.values(r.drafts).filter((d) => d.mr === entry.mrKey && d.path === file.path && (d.newLine !== null || d.oldLine !== null))
    : []
  const stacked = !entry.mrKey && entry.touchedBy.length > 0
  const header = `${STATUS_WORD[file.status]}${file.status === 'R' ? ` · renamed from ${file.oldPath}` : ''} · ${entry.mrKey ? `!${iidOf(entry.mrKey)} · ${entry.repo}` : entry.scope}`
  let body: React.ReactNode
  const pictureMr = entry.mrKey ?? entry.chatMr
  const isPicture = file.binary && previewMime(file.path) !== null && !!pictureMr
  if (isPicture) {
    body = (
      <ImageDiff
        slug={r.slug}
        mr={pictureMr}
        path={file.path}
        oldPath={file.oldPath}
        status={file.status}
        view={props.imageView}
        sha={commit ?? (sinceReady && since ? since.to : null)}
        from={commit === null && sinceReady && since ? since.from : undefined}
      />
    )
  } else if (file.binary) body = <p className="note">Binary file, no text diff.</p>
  else if (file.generated && !props.generatedShown) {
    body = (
      <p className="note">
        Generated file. The build or a tool writes it, so it is folded. <button onClick={props.onShowGenerated}>Show the diff</button>
      </p>
    )
  } else if (previewing) body = <MarkdownPreview source={file.lines!.join('\n')} />
  else if (lv.hunks.length === 0) body = <p className="note">No line of this file changed at this noise level.</p>
  else {
    /** The rows under a line: its line chat, its comment form, its threads and its drafts. */
    const extraRows = (l: LineObj, id: string, span: number): React.ReactNode[] => {
      if (partial) return [] // the lines of one commit are not the lines of HEAD, where comments go
      const target = targetOf(l)
      const t = target && target !== 'choose' ? target : null
      // Threads show on a merged change too, where the line takes no new comment
      const at = t ?? shownTarget(l)
      const threads = at ? visibleThreads(at.mr, at.path ?? file.path, at.oldPath ?? file.oldPath, { o: at.oldLine, n: at.newLine }) : []
      const drafts = at ? Object.values(r.drafts).filter((d) => draftAtLine(d, at.mr, at.path ?? file.path, { o: at.oldLine, n: at.newLine })) : []
      const rows: React.ReactNode[] = []
      if (chatAt === id && entry.chatSha) {
        const keys = entry.mrKey ? [entry.mrKey] : entry.partMrs
        rows.push(
          <tr key={'c' + id} className="extra">
            <td colSpan={span}>
              <LineChat
                slug={r.slug}
                file={file}
                line={l}
                mrs={keys.map((k) => ({
                  iid: r.mrByKey(k)?.snapshot.info.ref.iid ?? 0,
                  title: r.mrByKey(k)?.snapshot.info.title ?? '',
                  description: r.mrByKey(k)?.snapshot.info.description ?? '',
                  merged: r.mrByKey(k)?.snapshot.info.state === 'merged'
                }))}
                combined={!entry.mrKey}
                chatMr={entry.chatMr}
                chatSha={entry.chatSha}
                onClose={() => setChatAt(null)}
              />
            </td>
          </tr>
        )
      }
      if (formAt === id && target) {
        const choose = target === 'choose'
        rows.push(
          <tr key={'f' + id} className="extra">
            <td colSpan={span}>
              <CommentForm
                submitLabel="Comment"
                hint={t ? 'Goes to !' + iidOf(t.mr) + ', ' + (t.newLine !== null ? 'line ' + t.newLine : 'old line ' + t.oldLine) : undefined}
                select={
                  choose
                    ? {
                        label: 'No single change request changed this line. Post it as a general comment on',
                        value: chosen,
                        onChange: setChosen,
                        options: openMrsOfPart.map((k) => ({
                          value: k,
                          label: '!' + iidOf(k) + ' ' + (r.mrByKey(k)?.snapshot.info.title ?? '').slice(0, 50)
                        }))
                      }
                    : undefined
                }
                onCancel={() => setFormAt(null)}
                onSubmit={(text) => {
                  if (t) return post(t, text)
                  // No owner: a file comment on the chosen change, with that change's own path
                  const m = r.mrByKey(chosen)
                  const f = m?.files.find((x) => x.path === file.path || x.oldPath === file.oldPath)
                  return post(
                    {
                      mr: chosen,
                      path: f?.path ?? file.path,
                      oldPath: f?.oldPath ?? file.oldPath,
                      oldLine: null,
                      newLine: null,
                      diffRefs: m!.snapshot.info.diffRefs
                    },
                    text
                  )
                }}
              />
            </td>
          </tr>
        )
      }
      if (at && (threads.length > 0 || drafts.length > 0)) {
        rows.push(
          <tr key={'t' + id} className="extra">
            <td colSpan={span}>
              {threads.map((th) => (
                <ThreadCard key={th.id} mrKey={at.mr} thread={th} mrOpen={r.mrByKey(at.mr)?.snapshot.info.state === 'opened'} />
              ))}
              {drafts.map((d) => (
                <DraftCard key={d.id} draft={d} />
              ))}
            </td>
          </tr>
        )
      }
      return rows
    }

    /** The buttons at the start of a line: comment, and ask the AI. A merged change shows a stripe in place of the comment button. */
    const gutter = (l: LineObj, id: string): React.ReactNode => {
      if (partial) return null
      const target = targetOf(l)
      return (
        <>
          {target ? (
            <button
              className="plusbtn"
              aria-label="Comment on this line"
              title="Comment on this line"
              onClick={() => (setFormAt(id), setChosen(openMrsOfPart[0] ?? ''))}
            >
              +
            </button>
          ) : (
            <span className="stripe" role="img" aria-label="Read-only: merged change request" title="Read-only: merged change request" />
          )}
          {entry.chatSha && (
            <button
              className="askbtn"
              aria-label="Ask the AI about this line"
              title="Ask the AI about this line"
              onClick={() => setChatAt(chatAt === id ? null : id)}
            >
              ✦
            </button>
          )}
        </>
      )
    }
    const wrapClass = props.wrap ? ' wrap' : ''
    // With wrapping, the table has fixed columns, so the code columns share the width and a long line breaks inside its own cell.
    const wrapCols = (cols: ('ln' | 'sign' | 'code')[]): React.ReactNode =>
      props.wrap ? (
        <colgroup>
          {cols.map((c, i) => (
            <col key={i} className={'w' + c} />
          ))}
        </colgroup>
      ) : null
    const rowClass = (l: LineObj): string => (l.t === '+' ? 'add' : l.t === '-' ? 'del' : 'ctx')
    const hunkRow = (key: string, h: LineObj[], span: number): React.ReactNode => {
      const firstOld = h.find((l) => l.o !== null)?.o
      const firstNew = h.find((l) => l.n !== null)?.n
      return (
        <tr key={key} className="hunk">
          <td colSpan={span}>
            @@ old {firstOld ?? '–'} · new {firstNew ?? '–'} @@
          </td>
        </tr>
      )
    }

    if (props.layout === 'side') {
      // Side by side: a run of removed lines sits beside the run of added lines that follows it.
      body = (
        <table className={'diff side' + wrapClass} data-testid="diff-table">
          {wrapCols(['ln', 'code', 'ln', 'sign', 'code'])}
          <tbody>
            {hunks.map((h, i) => {
              const rows: React.ReactNode[] = [hunkRow('h' + i, h, 5)]
              let j = 0
              while (j < h.length) {
                if (h[j].t === ' ') {
                  const l = h[j]
                  const id = i + ':' + j
                  rows.push(
                    <tr key={'l' + id} data-new-line={l.n ?? undefined} className="ctx">
                      <td className="ln">{l.o}</td>
                      <td className="code">{codeOf(l)}</td>
                      <td className="ln">
                        {gutter(l, id)}
                        {l.n}
                      </td>
                      <td className="sign" />
                      <td className="code">{codeOf(l)}</td>
                    </tr>,
                    ...extraRows(l, id, 5)
                  )
                  j++
                  continue
                }
                const blockId = entry.id + ':' + i + ':' + j
                const del: { l: LineObj; j: number }[] = []
                const add: { l: LineObj; j: number }[] = []
                while (j < h.length && h[j].t === '-') del.push({ l: h[j], j: j++ })
                while (j < h.length && h[j].t === '+') add.push({ l: h[j], j: j++ })
                const kind = del.length === 0 ? 'add' : add.length === 0 ? 'del' : 'mod'
                for (let k = 0; k < Math.max(del.length, add.length); k++) {
                  const a = del[k]
                  const b = add[k]
                  const idA = a ? i + ':' + a.j : ''
                  const idB = b ? i + ':' + b.j : ''
                  rows.push(
                    <tr
                      key={'p' + i + ':' + (a?.j ?? 'x') + ':' + (b?.j ?? 'x')}
                      data-new-line={b?.l.n ?? undefined}
                      className="pair"
                      data-change={blockId}
                      data-change-start={k === 0 ? '' : undefined}
                      data-kind={kind}
                    >
                      <td className="ln">
                        {a && gutter(a.l, idA)}
                        {a?.l.o}
                      </td>
                      <td className={'code' + (a ? ' del' : ' empty')}>{a && codeOf(a.l)}</td>
                      <td className="ln">
                        {b && gutter(b.l, idB)}
                        {b?.l.n}
                      </td>
                      <td className="sign">{b ? '+' : ''}</td>
                      <td className={'code' + (b ? ' add' : ' empty')}>{b && codeOf(b.l)}</td>
                    </tr>
                  )
                  if (a) rows.push(...extraRows(a.l, idA, 5))
                  if (b) rows.push(...extraRows(b.l, idB, 5))
                }
              }
              return rows
            })}
          </tbody>
        </table>
      )
    } else if (props.layout === 'full' && file.lines) {
      // Full file: the new file from its first line to its last, with the added lines marked. Removed lines are not in it.
      const inHunk = new Map<number, LineObj>()
      let offset = 0
      const offsetAt = new Map<number, number>()
      for (const l of lv.hunks.flat()) {
        if (l.n !== null) {
          inHunk.set(l.n, l)
          if (l.o !== null) offset = l.n - l.o
          offsetAt.set(l.n, offset)
        }
      }
      let lastOffset = 0
      const blocks = finalBlocks(lv.hunks, file.lines.length)
      const marksOf = (at: number, start: boolean): Record<string, string | undefined> => ({
        'data-change': entry.id + ':' + blocks[at].before,
        'data-change-start': start ? '' : undefined,
        'data-kind': blocks[at].kind
      })
      /** The removed lines of a block: a thin bar that opens them. */
      const removedRows = (at: number): React.ReactNode[] => {
        const { removed, before } = blocks[at]
        if (removed.length === 0) return []
        const key = entry.id + ':' + before
        const open = shownRemoved.has(key)
        const label = `${removed.length} removed ${removed.length === 1 ? 'line' : 'lines'}`
        return [
          <tr key={'g' + before} className="gone" {...marksOf(at, true)}>
            <td colSpan={4}>
              <button
                className="gonebar"
                data-testid="removed-bar"
                aria-expanded={open}
                title={open ? 'Hide the removed lines' : 'Show the removed lines'}
                onClick={() => setShownRemoved((old) => (open ? new Set([...old].filter((k) => k !== key)) : new Set(old).add(key)))}
              >
                {open ? '▾' : '▸'} {label}
              </button>
            </td>
          </tr>,
          ...(open
            ? removed.map((l) => (
                <tr key={'o' + l.o} className="del" {...marksOf(at, false)}>
                  <td className="ln" />
                  <td className="ln">{l.o}</td>
                  <td className="sign">−</td>
                  <td className="code">{codeOf(l)}</td>
                </tr>
              ))
            : [])
        ]
      }
      body = (
        <table className={'diff full' + wrapClass} data-testid="diff-table">
          {wrapCols(['ln', 'ln', 'sign', 'code'])}
          <tbody>
            {file.lines.map((text, idx) => {
              const n = idx + 1
              const known = inHunk.get(n)
              if (known) lastOffset = offsetAt.get(n) ?? lastOffset
              const l: LineObj = known ?? { t: ' ', o: n - lastOffset, n, x: text }
              const id = 'full:' + n
              const here = blocks.findIndex((x) => x.before === n)
              const at = blocks.findIndex((x) => x.end !== null && x.before <= n && n <= x.end)
              return [
                ...(here >= 0 ? removedRows(here) : []),
                <tr
                  key={id}
                  data-new-line={n}
                  className={rowClass(l)}
                  {...(at >= 0 ? marksOf(at, blocks[at].before === n && blocks[at].removed.length === 0) : {})}
                >
                  <td className="ln">{gutter(l, id)}</td>
                  <td className="ln">{n}</td>
                  <td className="sign">{l.t === '+' ? '+' : ''}</td>
                  <td className="code">
                    <Code text={text} tokens={hl.newLine(n)} />
                  </td>
                </tr>,
                ...extraRows(l, id, 4)
              ]
            })}
            {blocks.map((x, at) => (x.before > file.lines!.length ? removedRows(at) : null))}
          </tbody>
        </table>
      )
    } else {
      body = (
        <table className={'diff' + wrapClass} data-testid="diff-table">
          {wrapCols(['ln', 'ln', 'sign', 'code'])}
          <tbody>
            {hunks.map((h, i) => {
              const blocks = changeBlocks(h)
              return [
                hunkRow('h' + i, h, 4),
                ...h.flatMap((l, j) => {
                  const id = i + ':' + j
                  const block = blocks.find((x) => x.from <= j && j <= x.to)
                  return [
                    <tr
                      key={'l' + id}
                      data-new-line={l.n ?? undefined}
                      className={rowClass(l)}
                      data-change={block && entry.id + ':' + i + ':' + block.from}
                      data-change-start={block?.from === j ? '' : undefined}
                      data-kind={block?.kind}
                    >
                      <td className="ln">
                        {gutter(l, id)}
                        {l.o ?? ''}
                      </td>
                      <td className="ln">{l.n ?? ''}</td>
                      <td className="sign">{l.t === '+' ? '+' : l.t === '-' ? '−' : ''}</td>
                      <td className="code">{codeOf(l)}</td>
                    </tr>,
                    ...extraRows(l, id, 4)
                  ]
                })
              ]
            })}
          </tbody>
        </table>
      )
    }
  }

  const headLabel = (
    <label className={`commitchip headchip ${commit === null ? 'on' : ''}`} title="Viewed: the whole change, HEAD (v)">
      <input type="checkbox" data-testid="viewed-now" aria-label="Viewed" checked={props.viewed} onChange={(e) => props.onViewed(e.target.checked)} />
      <button className="chipbtn" data-testid="head-chip" title="The whole change" onClick={() => setCommit(null)}>
        {entry.mrKey ? 'HEAD' : 'Viewed'}
      </button>
    </label>
  )

  return (
    <div>
      <div className="fileheader" data-testid="file-header">
        <div className="fh1">
          <span className="fpath mono">
            <span className="fdir">{dirOf(file.path)}</span>
            <strong>{nameOf(file.path)}</strong>
          </span>
          {mr && mr.snapshot.info.state !== 'opened' && <span className="statechip">{STATE_CHIP[mr.snapshot.info.state] ?? mr.snapshot.info.state}</span>}
          <span className="grow" />
          <span className={`filestatus ${file.status}`} data-testid="file-scope" title={entry.mrKey || stacked ? header : undefined}>
            {entry.mrKey || stacked ? STATUS_WORD[file.status] : header}
          </span>
          <span className="counts">
            <span className="plus">+{lv.add}</span> <span className="minus">−{lv.del}</span>
          </span>
        </div>
        <div className="fh2">
          {entry.mrKey && (
            <span className="commits" data-testid="commit-chips">
              {commits.length > COMMIT_CHIPS && (
                <select
                  className="morecommits mono"
                  aria-label="Older commits"
                  value=""
                  data-testid="more-commits"
                  onChange={(e) => e.target.value && setCommit(e.target.value)}
                >
                  <option value="">+{commits.length - COMMIT_CHIPS} more</option>
                  {commits.slice(0, -COMMIT_CHIPS).map((c) => (
                    <option key={c.sha} value={c.sha}>
                      {c.short} {c.subject}
                    </option>
                  ))}
                </select>
              )}
              {commits.slice(-COMMIT_CHIPS).map((c) => (
                <label
                  key={c.sha}
                  className={`commitchip mono ${commit === c.sha ? 'on' : ''}`}
                  title={`${c.subject}\n${c.author}, ${relativeTime(c.date)} (${fullDateTime(c.date)})`}
                  data-testid={c.uncommitted ? 'commit-uncommitted' : `commit-${c.short}`}
                >
                  <input
                    type="checkbox"
                    aria-label={c.uncommitted ? 'Uncommitted changes viewed' : `Commit ${c.short} viewed`}
                    checked={commitViewed(c)}
                    onChange={(e) => toggleCommitViewed(c, e.target.checked)}
                  />
                  <button className="chipbtn mono" onClick={() => setCommit(commit === c.sha ? null : c.sha)}>
                    {c.uncommitted ? 'uncommitted' : c.short}
                  </button>
                </label>
              ))}
              {headLabel}
            </span>
          )}
          {stacked && (
            <span className="stackgroup">
              <StackBadge touchedBy={entry.touchedBy} />
              <span className="stackmrs mono" data-testid="stack-mrs">
                {entry.touchedBy.map((t) => (
                  <span key={t.label} title={t.title}>
                    {t.label}
                  </span>
                ))}
              </span>
            </span>
          )}
          {!entry.mrKey && headLabel}
          {commit && (
            <span className="statechip commitonly">{commitName(commit) === 'uncommitted' ? 'uncommitted work' : `commit ${commitName(commit)}`} only</span>
          )}
          <SyntaxNotice notice={hl.notice} />
          <span className="grow" />
          {isPicture ? (
            <ViewControls kind="image" view={props.imageView} onView={props.onImageView} />
          ) : file.binary ? null : ( // a binary file with no preview has no lines, so no view choice applies
            <ViewControls
              kind="text"
              layout={props.layout}
              onLayout={props.onLayout}
              context={props.context}
              onContext={props.onContext}
              wrap={props.wrap}
              onWrap={props.onWrap}
              preview={canPreview ? { on: previewing, set: props.onMdPreview } : undefined}
            />
          )}
        </div>
      </div>
      {commit && (
        <div className="banner warn commitbanner" data-testid="commit-banner">
          {atCommit?.sha === commit && atCommit.error
            ? atCommit.error
            : `Only the change of ${commitName(commit) === 'uncommitted' ? 'the uncommitted work' : `commit ${commitName(commit)}`} to this file. Choose HEAD to comment: comments go on HEAD.`}
        </div>
      )}
      {sinceReady && since && (
        <div className="banner warn commitbanner" data-testid="since-banner">
          Since viewed: only what {since.count === 1 ? 'the last commit' : `the last ${since.count} commits`} changed in this file, after the commits you
          viewed. Switch to Whole change to see the whole change and to comment: comments go on HEAD.
        </div>
      )}
      {!commit && (wholeFile.length > 0 || wholeFileDrafts.length > 0) && (
        <div className="wholefile" data-testid="whole-file">
          <div className="muted small">On the whole file</div>
          {wholeFile.map((th) => (
            <ThreadCard key={th.id} mrKey={entry.mrKey!} thread={th} mrOpen={mr?.snapshot.info.state === 'opened'} />
          ))}
          {wholeFileDrafts.map((d) => (
            <DraftCard key={d.id} draft={d} />
          ))}
        </div>
      )}
      {!commit && lineDrafts.length > 0 && (
        <div className="wholefile" data-testid="line-drafts">
          {lineDrafts.map((d) => (
            <div key={d.id}>
              <span className="muted small">line {d.newLine ?? d.oldLine}</span>
              <DraftCard draft={d} />
            </div>
          ))}
        </div>
      )}
      {!commit && hidden.length > 0 && (
        <details key={String(previewing)} className="wholefile" data-testid="hidden-threads" open={previewing || undefined}>
          <summary>
            {hidden.length} {hidden.length === 1 ? 'thread' : 'threads'} on lines {previewing ? 'of this file' : 'hidden by the noise filter'}
          </summary>
          {hidden.map((th) => (
            <div key={th.id}>
              <span className="muted small">line {th.position!.newLine ?? th.position!.oldLine}</span>
              <ThreadCard mrKey={entry.mrKey!} thread={th} mrOpen={mr?.snapshot.info.state === 'opened'} />
            </div>
          ))}
        </details>
      )}
      {body}
    </div>
  )
}
