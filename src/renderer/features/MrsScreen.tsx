import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { reviewLabel, reviewLabelTip, type BuildResult } from '@shared/review'
import {
  DEFAULT_MR_FILTERS,
  DEFAULT_MR_SORT,
  DEFAULT_UPDATED_FILTER,
  type MrFilters,
  updatedFilterKey,
  approveAllCandidates,
  mrStateKey,
  mrVisible,
  SORT_KEYS,
  type MrSortKey
} from '@shared/mr-table'
import { rowApprovalFacts, rowFromSnapshot, stateCounts, tableOrder, type RowGroupMode } from '@shared/mr-rows'
import { parseBool, parseChoice, parseFlags, parseGroupModes, parseList, parseSort, sortToPref } from '@shared/view-prefs'
import { api } from '../api'
import { GLOBAL, reviewScope, usePref } from '../prefs'
import { useNavField } from '../nav'
import { ChangesTable, STATE_TEXT, type RowAction, type RowError } from './ChangesTable'
import { DiffTab } from './DiffTab'
import { ReviewChat } from './ReviewChat'
import { ReviewProvider, useReview } from './review-context'
import { SubmitDialog } from './SubmitDialog'
import { IssuesTab } from './IssuesTab'
import { AcTab } from './AcTab'
import { LocalChanges } from './LocalChanges'
import { NewReview } from './NewReview'
import { AiPanel } from './AiPanel'
import { useAvatars } from './ui'

type Tab = 'mrs' | 'summarised' | 'diff' | 'issues' | 'ac'
const TAB_IDS: Tab[] = ['mrs', 'summarised', 'diff', 'issues', 'ac']
const GROUP_MODES: RowGroupMode[] = ['none', 'repo', 'state', 'approval', 'updated']

/** The icon of a rail item: a 16 pixel line drawing, no text. */
function RailIcon(props: { name: Tab | 'linear' | 'stacked' }): React.JSX.Element {
  const paths: Record<string, React.ReactNode> = {
    mrs: (
      <>
        <circle cx="4" cy="3.5" r="1.6" />
        <circle cx="4" cy="12.5" r="1.6" />
        <circle cx="12" cy="12.5" r="1.6" />
        <path d="M4 5.1v5.8M12 10.9V7.5A2.5 2.5 0 0 0 9.5 5H8" />
      </>
    ),
    diff: (
      <>
        <rect x="2.5" y="1.8" width="11" height="12.4" rx="1.6" />
        <path d="M5.5 6h5M8 3.8v4.4M5.5 11h5" />
      </>
    ),
    summarised: <path d="M2.5 3.5h11M2.5 6.8h11M2.5 10.1h7M2.5 13.2h4" />,
    linear: <path d="M3 3.5h10M3 8h10M3 12.5h10" />,
    stacked: <path d="M8 2 14 5 8 8 2 5ZM2 8l6 3 6-3M2 11l6 3 6-3" />,
    issues: (
      <>
        <circle cx="8" cy="8" r="5.8" />
        <circle cx="8" cy="8" r="1.4" />
      </>
    ),
    ac: (
      <>
        <circle cx="8" cy="8" r="5.8" />
        <path d="m5.4 8.2 1.9 1.9 3.3-3.8" />
      </>
    )
  }
  return (
    <svg
      className="ricon"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[props.name]}
    </svg>
  )
}

const TABS: { id: Tab; label: string; testId: string }[] = [
  { id: 'mrs', label: 'Code changes', testId: 'tab-mrs' },
  { id: 'diff', label: 'Diff', testId: 'tab-diff' },
  { id: 'summarised', label: 'Summarised', testId: 'tab-summarised' },
  { id: 'issues', label: 'Issues', testId: 'tab-issues' },
  { id: 'ac', label: 'Acceptance criteria', testId: 'tab-ac' }
]

/** The keys 1 to 6 follow the rail from the top. Diff has no key of its own, because it is a group: its flavors Summarised, Linear and Stacked have the keys. */
const RAIL_KEYS: { tab: Tab; view?: 'mr' | 'combined' }[] = [
  { tab: 'mrs' },
  { tab: 'summarised' },
  { tab: 'diff', view: 'mr' },
  { tab: 'diff', view: 'combined' },
  { tab: 'issues' },
  { tab: 'ac' }
]
const TAB_KEY: Record<Tab, number | null> = { mrs: 1, diff: null, summarised: 2, issues: 5, ac: 6 }

// Other screens import the text of a state from here.
export { STATE_TEXT }

/** The review after a build: the MRs tab and the Diff tab, with live data from the watcher. */
export function MrsScreen(props: {
  result: BuildResult
  slug: string
  onHome: () => void
  onReload: (hard?: boolean) => void
  refreshing?: boolean
  refreshError?: string | null
}): React.JSX.Element {
  return (
    <ReviewProvider
      slug={props.slug}
      result={props.result}
      onReload={props.onReload}
      refreshing={props.refreshing ?? false}
      refreshError={props.refreshError ?? null}
    >
      <Screen onHome={props.onHome} />
    </ReviewProvider>
  )
}

/** The line of the refresh banner: remote changes by number, local changes by branch. */
function changedText(keys: string[], mrs: BuildResult['mrs']): string {
  const infos = keys.map((k) => mrs.find((m) => m.key === k)?.snapshot.info)
  const remote = keys.filter((_, i) => infos[i]?.ref.provider !== 'local').map((k) => `!${k.slice(k.lastIndexOf('!') + 1)}`)
  const local = infos.flatMap((info) => (info?.ref.provider === 'local' ? [info.sourceBranch] : []))
  const parts = [remote.length > 0 ? `New commits on ${remote.join(', ')}` : '', local.length > 0 ? `New local changes on ${local.join(', ')}` : '']
  return `${parts.filter(Boolean).join('. ')}.`
}

function Screen(props: { onHome: () => void }): React.JSX.Element {
  const r = useReview()
  // The tab, the sort, the filters, the grouping and the collapsed groups of this review are kept in the settings file, for this review only.
  const scope = reviewScope(r.slug)
  const [tab, setTab] = usePref(scope, 'tab', (v) => parseChoice(v, TAB_IDS, 'mrs'))
  // The chevron of Diff folds the three flavors under it. The choice is the same for every review.
  const [flavorsOpen, setFlavorsOpen] = usePref(GLOBAL, 'railFlavors', (v) => parseBool(v, true))
  // Expanded, the diff fills the window. The header, the tabs and the file tree wait behind the edges until the pointer comes. It applies to the two views of the Diff tab only.
  const [expanded, setExpanded] = usePref(GLOBAL, 'diffExpanded', (v) => parseBool(v, false))
  const expandedNow = expanded && (tab === 'diff' || tab === 'summarised')
  useNavField('reviewTab', tab, (v) => setTab(parseChoice(v, TAB_IDS, 'mrs')))
  // The Diff tab has three flavors: Summarised, Linear and Stacked. The rail picks them, so the view of the Diff tab is kept here.
  const hasCombined = r.data.combined.length > 0
  const [diffView, setDiffView] = usePref<'mr' | 'combined'>(scope, 'diff.view', (v) => (v === 'combined' && hasCombined ? 'combined' : 'mr'))
  const partsBadge = r.data.combined.length > 0 && new Set(r.data.combined.map((p) => p.repo)).size < r.data.combined.length
  const combinedTip = !hasCombined
    ? 'Stacked needs 2+ change requests in the same repository'
    : [
        ...r.data.combined.filter((p) => p.reason).map((p) => `${p.repo}: a part ${p.reason}`),
        'Each part combines the change requests that merge cleanly in order.'
      ].join('\n')
  const [editing, setEditing] = useState(false)
  const [submitFor, setSubmitFor] = useState<string | null>(null)
  const { data } = r
  const draftCount = Object.keys(r.drafts).length
  useAvatars(r.people)
  const [mrSort, setMrSort] = usePref(scope, 'mrSort', (v) => parseSort(v, SORT_KEYS, DEFAULT_MR_SORT), sortToPref)
  /** A click sorts ascending, a second click descending, a third click returns to the order of the review. */
  const clickMrHeader = (key: MrSortKey): void => {
    const next = mrSort?.key !== key ? { key, dir: 'asc' as const } : mrSort.dir === 'asc' ? { key, dir: 'desc' as const } : null
    setMrSort(next)
  }
  const [filters, setFilters] = usePref(scope, 'mrFilters', (v): MrFilters => {
    const saved = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
    return {
      states: parseFlags(saved['states'], DEFAULT_MR_FILTERS.states),
      approvals: parseFlags(saved['approvals'], DEFAULT_MR_FILTERS.approvals),
      updated: parseFlags(saved['updated'], DEFAULT_UPDATED_FILTER)
    }
  })
  const [groupModes, setGroupModes] = usePref(scope, 'mrGroup', (v) => parseGroupModes(v, GROUP_MODES, []))
  const [collapsed, setCollapsed] = usePref(
    scope,
    'mrCollapsed',
    (v) => new Set(parseList(v)),
    (c) => [...c]
  )
  const [busy, setBusy] = useState<Record<string, RowAction>>({})
  const [errors, setErrors] = useState<Record<string, RowError>>({})
  const without = <T,>(o: Record<string, T>, keys: string[]): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))
  const act = async (key: string, action: RowAction): Promise<void> => {
    setBusy((b) => ({ ...b, [key]: action }))
    setErrors((e) => without(e, [key]))
    const res = await api.review.submit({
      slug: r.slug,
      approve: action === 'approve' ? [key] : [],
      unapprove: action === 'revoke' ? [key] : [],
      requestChanges: [],
      summaries: {},
      ready: action === 'mark-ready' ? [key] : [],
      draft: action === 'mark-draft' ? [key] : [],
      reopen: action === 'reopen' ? [key] : []
    })
    const error = res.ok ? res.value[key] : res.error
    setBusy((b) => without(b, [key]))
    // A write that worked is shown in the row at once. The review is not built again, so the tab, the scroll and the open file stay where they are.
    if (!error) return r.applyInPlace([key], action)
    setErrors((e) => ({ ...e, [key]: { action, message: error } }))
  }
  const approveAll = async (keys: string[]): Promise<void> => {
    setBusy((b) => ({ ...b, ...Object.fromEntries(keys.map((k) => [k, 'approve' as const])) }))
    setErrors((e) => without(e, keys))
    const res = await api.review.submit({ slug: r.slug, approve: keys, unapprove: [], requestChanges: [], summaries: {}, ready: [], draft: [] })
    const failed: Record<string, string> = res.ok ? res.value : Object.fromEntries(keys.map((k) => [k, res.error]))
    setBusy((b) => without(b, keys))
    r.applyInPlace(
      keys.filter((k) => !failed[k]),
      'approve'
    )
    if (Object.keys(failed).length === 0) return
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.entries(failed).map(([k, message]) => [k, { action: 'approve' as const, message }])) }))
  }
  const localMrs = data.mrs.filter((m) => m.snapshot.info.ref.provider === 'local')
  const rows = data.mrs
    .filter((m) => m.snapshot.info.ref.provider !== 'local')
    .map((m) => ({
      ...rowFromSnapshot(m, Object.values(r.drafts).filter((d) => d.mr === m.key).length),
      people: r.people
    }))
  const rowOrder = tableOrder(rows, mrSort, groupModes, filters)
  const stateCount = stateCounts(rows)
  const hiddenCount = rows.filter((x) => !mrVisible({ state: x.state, draft: x.draft, updatedAt: x.updatedAt, ...rowApprovalFacts(x) }, filters)).length
  const canApproveCount = rows.filter((x) => x.state === 'opened' && x.snapshot!.approvals.userCanApprove).length
  const approveAllNow = approveAllCandidates(
    rows.map((x) => ({
      key: x.id,
      iid: x.iid,
      repo: x.repo,
      state: x.state,
      author: x.snapshot!.info.author,
      userCanApprove: x.snapshot!.approvals.userCanApprove,
      userHasApproved: x.snapshot!.approvals.userHasApproved
    })),
    r.viewer
  )
  const anyBusy = Object.keys(busy).length > 0
  const visibleKey = useCallback(
    (key: string): boolean => {
      const m = rows.find((x) => x.id === key)
      return !m || mrVisible({ state: m.state, draft: m.draft, updatedAt: m.updatedAt, ...rowApprovalFacts(m) }, filters)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, filters]
  )
  const repoCount = new Set(data.mrs.map((m) => m.repo)).size
  const threadsAll = data.mrs.flatMap((m) => m.snapshot.threads.filter((t) => t.resolvable))
  const threadTotal = threadsAll.length
  const threadOpen = threadsAll.filter((t) => !t.resolved).length
  const fileIds = data.mrs.flatMap((m) => m.files.map((f) => `mr:${m.key}|${f.path}`))
  const fileTotal = fileIds.length
  const viewedCount = fileIds.filter((id) => r.viewed.has(id)).length
  // The keys 1 to 6 pick an item of the rail, unless the reviewer is typing. Ctrl+Tab and Ctrl+Shift+Tab walk through the tabs.
  const tabNow = useRef(tab)
  tabNow.current = tab
  const flavorNow = useRef({ setDiffView, hasCombined })
  flavorNow.current = { setDiffView, hasCombined }
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      // Ctrl+Tab goes to the next tab and Ctrl+Shift+Tab to the prior one, in the order of the tabs, also while typing
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') {
        e.preventDefault()
        const i = TABS.findIndex((x) => x.id === tabNow.current)
        setTab(TABS[(i + (e.shiftKey ? TABS.length - 1 : 1)) % TABS.length].id)
        return
      }
      const t = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [contenteditable]')) return
      const n = Number(e.key)
      const item = n >= 1 && n <= RAIL_KEYS.length ? RAIL_KEYS[n - 1] : null
      if (!item || (item.view === 'combined' && !flavorNow.current.hasCombined)) return
      if (item.view) flavorNow.current.setDiffView(item.view)
      setTab(item.tab)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // An Open card of the review chat shows the Diff tab.
  useEffect(() => {
    if (!r.nav) return
    const info = r.mrByKey(r.nav.mr)?.snapshot.info
    if (info && !visibleKey(r.nav.mr)) {
      const target = rows.find((x) => x.id === r.nav!.mr)
      const facts = target ? rowApprovalFacts(target) : { approverCount: 0, approvedByMe: false }
      // Turn on the one pill that shows the change: by me, else by others, else not approved.
      const pill = facts.approverCount === 0 ? 'notApproved' : facts.approvedByMe ? 'approvedByMe' : 'approvedByOthers'
      setFilters({
        states: { ...filters.states, [mrStateKey(info)]: true },
        approvals: { ...filters.approvals, [pill]: true },
        updated: { ...DEFAULT_UPDATED_FILTER, ...filters.updated, [updatedFilterKey(info.updatedAt)]: true }
      })
    }
    setTab('diff')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.nav?.nonce])

  return (
    <div className={expandedNow ? 'page wide expanded' : 'page wide'} data-testid="mrs-tab">
      <div className={r.refreshBanner || r.sections.pending || r.sections.error ? 'reviewtop alert' : 'reviewtop'}>
        <header className="reviewhead">
          <button className="ghost" onClick={props.onHome} title="Back to the reviews">
            ← Reviews
          </button>
          <div className="headtitle">
            <h1 data-testid="review-name" title={reviewLabelTip(data.id, data.title)}>
              {reviewLabel(data.id, data.title)}
            </h1>
            <span className="sub" data-testid="subtitle">
              {[
                rows.length > 0 || localMrs.length === 0 ? `${rows.length} remote ${rows.length === 1 ? 'change' : 'changes'}` : '',
                localMrs.length > 0 ? `${localMrs.length} local ${localMrs.length === 1 ? 'change' : 'changes'}` : ''
              ]
                .filter(Boolean)
                .join(', ')}{' '}
              in {repoCount} {repoCount === 1 ? 'repository' : 'repositories'}
              {data.viewer && ` · signed in as ${data.viewer}`}
              {data.issues.length > 0 && ` · ${data.issues.map((t) => t.key).join(', ')}`}
            </span>
          </div>
          <button
            className="editreview"
            data-testid="edit-review"
            title="Add or remove remote changes, local changes and issues"
            onClick={() => setEditing(true)}
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M11.5 2.5l2 2L5 13l-3 1 1-3z" strokeLinejoin="round" />
              <path d="M10 4l2 2" />
            </svg>
            Edit review
          </button>
          <span className="grow" />

          <button className="ghost" onClick={() => r.reload()} disabled={r.refreshing} aria-busy={r.refreshing}>
            {r.refreshing ? 'Reloading…' : 'Reload'}
          </button>
          <AiPanel />
        </header>
        {r.refreshBanner && (
          <div className="banner warn" data-testid="refresh-banner">
            {changedText(r.refreshBanner, data.mrs)}{' '}
            <button onClick={() => r.reload()} disabled={r.refreshing}>
              {r.refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        )}
        {r.refreshError && (
          <div className="banner warn" data-testid="refresh-error">
            The reload failed, so this page still shows the last build. {r.refreshError}
          </div>
        )}
        {(r.sections.pending || r.sections.error) && (
          <div
            className="banner warn"
            data-testid="sections-banner"
            title={r.sections.error ?? (r.sections.problems.length > 0 ? r.sections.problems.slice(0, 8).join('\n') : undefined)}
          >
            {r.sections.error
              ? 'The AI could not write the Summarised page. Open the Summarised tab and press Try again.'
              : r.sections.problems.length > 0
                ? `The Summarised page is out of date: the changes moved since it was written (${r.sections.problems.length} problem(s)). The AI is writing it again.`
                : r.sections.context === 'gathering'
                  ? 'Gathering context for the Summarised page…'
                  : 'The AI is writing the Summarised page…'}
          </div>
        )}
      </div>
      <div className="reviewbody">
        <div className="tabs" role="tablist">
          {TABS.map((t) =>
            t.id === 'summarised' && !flavorsOpen ? null : (
              <Fragment key={t.id}>
                <button
                  role="tab"
                  aria-selected={tab === t.id}
                  className={[tab === t.id ? 'on' : '', t.id === 'summarised' ? 'flavor' : ''].filter(Boolean).join(' ')}
                  data-testid={t.testId}
                  onClick={() => setTab(t.id)}
                >
                  <RailIcon name={t.id} />
                  <span className="tlabel">{t.label}</span>
                  {TAB_KEY[t.id] !== null && <span className="tkey">{TAB_KEY[t.id]}</span>}
                  {t.id === 'diff' && (
                    <span
                      className="tchev"
                      role="button"
                      tabIndex={0}
                      data-testid="flavors-toggle"
                      aria-expanded={flavorsOpen}
                      aria-label={flavorsOpen ? 'Fold the views of Diff' : 'Show the views of Diff'}
                      title={flavorsOpen ? 'Fold the views of Diff' : 'Show the views of Diff'}
                      onClick={(e) => {
                        e.stopPropagation()
                        setFlavorsOpen(!flavorsOpen)
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' && e.key !== ' ') return
                        e.preventDefault()
                        e.stopPropagation()
                        setFlavorsOpen(!flavorsOpen)
                      }}
                    >
                      {flavorsOpen ? '▾' : '▸'}
                    </span>
                  )}
                  <span className="tmeta">
                    {t.id === 'issues' && (
                      <span className="tcount" data-testid="count-issues">
                        {data.issues.length}
                      </span>
                    )}
                    {t.id === 'mrs' && (
                      <>
                        <span className="tcount" data-testid="count-mrs">
                          {data.mrs.length}/{data.mrs.length + data.skipped.length}
                        </span>
                        {threadTotal > 0 && (
                          <span className="tthreads" title={`${threadOpen} open of ${threadTotal} threads`}>
                            💬 {threadOpen}/{threadTotal}
                          </span>
                        )}
                      </>
                    )}
                    {t.id === 'diff' && (
                      <>
                        {!flavorsOpen && (
                          <span className="tflavor" data-testid="current-flavor">
                            {tab === 'summarised' ? 'Summarised' : diffView === 'combined' ? 'Stacked' : 'Linear'}
                          </span>
                        )}
                        <span className="tcount" data-testid="count-diff">
                          {viewedCount}/{fileTotal}
                        </span>
                        {draftCount > 0 && (
                          <span className="tdrafts" data-testid="count-drafts" title="Your drafts, not posted yet">
                            {draftCount} {draftCount === 1 ? 'draft' : 'drafts'}
                          </span>
                        )}
                      </>
                    )}
                    {t.id === 'ac' && (
                      <span className="acdots" data-testid="ac-dots">
                        {(r.ai?.criteria ?? []).length > 0 && (
                          <span className="acmet">
                            {(r.ai?.criteria ?? []).filter((c) => r.ai?.ac?.checklist?.find((e) => e.ac === c.name)?.state === 'covered').length} of{' '}
                            {(r.ai?.criteria ?? []).length} met
                          </span>
                        )}
                        {(r.ai?.criteria ?? []).map((c, n) => {
                          const st = r.ai?.ac?.checklist?.find((e) => e.ac === c.name)?.state ?? 'none'
                          return (
                            <span key={c.name} className={`acdot ${st}`} title={c.name}>
                              {n + 1}
                            </span>
                          )
                        })}
                      </span>
                    )}
                  </span>
                </button>
                {t.id === 'summarised' && (
                  <>
                    <button
                      className={`flavor ${tab === 'diff' && diffView === 'mr' ? 'on' : ''}`}
                      data-testid="flavor-mr"
                      onClick={() => {
                        setDiffView('mr')
                        setTab('diff')
                      }}
                    >
                      <RailIcon name="linear" />
                      <span className="tlabel">Linear</span>
                      <span className="tkey" aria-hidden="true">
                        3
                      </span>
                    </button>
                    <button
                      className={`flavor ${tab === 'diff' && diffView === 'combined' ? 'on' : ''}`}
                      data-testid="flavor-combined"
                      disabled={!hasCombined}
                      title={combinedTip}
                      onClick={() => {
                        setDiffView('combined')
                        setTab('diff')
                      }}
                    >
                      <RailIcon name="stacked" />
                      <span className="tlabel">Stacked</span>
                      <span className="tkey" aria-hidden="true">
                        4
                      </span>
                      {partsBadge && (
                        <span className="tmeta">
                          <span className="parts">{r.data.combined.length} parts</span>
                        </span>
                      )}
                    </button>
                  </>
                )}
              </Fragment>
            )
          )}
        </div>
        <div className="reviewmain">
          {tab === 'diff' && (
            <DiffTab
              mode="diff"
              visible={visibleKey}
              order={rowOrder}
              view={diffView}
              onView={setDiffView}
              expanded={expandedNow}
              onToggleExpanded={() => setExpanded(!expanded)}
            />
          )}
          {tab === 'summarised' && <DiffTab mode="summarised" visible={visibleKey} expanded={expandedNow} onToggleExpanded={() => setExpanded(!expanded)} />}
          {tab !== 'diff' && tab !== 'summarised' && (
            <div className="tabpane">
              {tab === 'issues' && (
                <div className="panelcard">
                  <IssuesTab />
                </div>
              )}
              {tab === 'ac' && <AcTab />}
              {tab === 'mrs' && (
                <div className="panelcard">
                  <ChangesTable
                    rows={rows}
                    sort={mrSort}
                    onSort={clickMrHeader}
                    filters={filters}
                    onFilters={setFilters}
                    groupModes={groupModes}
                    onGroupModes={setGroupModes}
                    collapsed={collapsed}
                    onCollapsed={setCollapsed}
                    onAction={(row, action) => void act(row.id, action)}
                    onSubmit={(row) => setSubmitFor(row.id)}
                    busy={busy}
                    errors={errors}
                    headTestId="mrs-summary"
                    head={
                      <>
                        <strong>Remote changes</strong>
                        <span className="muted">
                          {stateCount.draft} draft · {stateCount.opened} open · {stateCount.merged} merged · {stateCount.closed} closed
                          {hiddenCount > 0 && `, ${hiddenCount} hidden`}
                        </span>
                        {canApproveCount > 0 ? (
                          <span className="okline">{canApproveCount} you can approve</span>
                        ) : (
                          <span className="muted">none for you to approve</span>
                        )}
                      </>
                    }
                    toolbar={
                      approveAllNow.keys.length > 0 && (
                        <button className="primary" title={approveAllNow.tooltip} disabled={anyBusy} onClick={() => void approveAll(approveAllNow.keys)}>
                          {anyBusy ? 'Approving…' : `Approve all (${approveAllNow.keys.length})`}
                        </button>
                      )
                    }
                    emptyText={
                      rows.length === 0
                        ? 'No remote changes in this review. Use Edit review to add a GitLab or GitHub URL.'
                        : `No remote change has the states and approvals turned on. Turn more on above to see the review's ${rows.length} remote changes.`
                    }
                  />
                  {data.skipped.length > 0 && (
                    <>
                      <h3>Skipped</h3>
                      <ul className="checklist mono">
                        {data.skipped.map((s) => (
                          <li key={s.key} className="muted">
                            – {s.key} ({s.reason}) {s.title}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <LocalChanges mrs={localMrs} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {editing && (
        <NewReview
          edit={{
            slug: r.slug,
            result: data,
            drafts: Object.values(r.drafts).reduce<Record<string, number>>((n, d) => ({ ...n, [d.mr]: (n[d.mr] ?? 0) + 1 }), {})
          }}
          onClose={() => setEditing(false)}
          onCreated={() => {
            setEditing(false)
            r.reload(true) // the list of changes or issues may differ, so the screen starts again
          }}
        />
      )}
      <ReviewChat />
      {submitFor && r.mrByKey(submitFor) && <SubmitDialog mrs={[r.mrByKey(submitFor)!]} onClose={() => setSubmitFor(null)} />}
    </div>
  )
}
