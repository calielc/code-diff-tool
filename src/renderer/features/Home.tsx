import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fullDateTime, relativeTime } from '@shared/relative-time'
import { reviewLabel, reviewLabelTip, reviewWithId, type ReviewSummary } from '@shared/review'
import type { LaunchRequest } from '@shared/launch'
import type { MrStateKey } from '@shared/mr-table'
import { parseChoice, parseSort, parseText } from '@shared/view-prefs'
import { api } from '../api'
import { useNavField } from '../nav'
import { HOME, usePref } from '../prefs'
import { AddToReview } from './AddToReview'
import { NewReview } from './NewReview'
import { MineList } from './MineList'
import { useMine } from './useMine'
import { StateIcon } from './ui'
import { PIPELINE_BADNESS, pendingChanges, REVIEW_POLL_MS, type ReviewStatus } from '@shared/review-status'

type Tab = 'reviews' | 'assigned' | 'reviewer'
type SortKey = 'title' | 'issues' | 'lastOpened' | 'state' | 'approved' | 'comments' | 'pipeline'
const SORT_KEYS: SortKey[] = ['title', 'issues', 'lastOpened', 'state', 'approved', 'comments', 'pipeline']
const DEFAULT_SORT: { key: SortKey; dir: 'asc' | 'desc' } = { key: 'lastOpened', dir: 'desc' }
const TABS: Tab[] = ['reviews', 'assigned', 'reviewer']

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) // PROJ-2 before PROJ-10

const when = fullDateTime

/** The status of a review: undefined while it is read, null when nothing could be read. */
type StatusMap = Record<string, ReviewStatus | null | undefined>

function compare(a: ReviewSummary, b: ReviewSummary, key: SortKey, status: StatusMap): number {
  switch (key) {
    case 'title':
      return collator.compare(reviewLabel(a.id, a.title), reviewLabel(b.id, b.title))
    case 'issues':
      return (a.issueCount ?? -1) - (b.issueCount ?? -1)
    // A review with no status yet comes first when ascending, like a column with no value in the tables of changes.
    // The changes that are still to do: the review with the most open and draft changes comes last when ascending.
    case 'state': {
      const left = (s: ReviewStatus | null | undefined): number => (s ? pendingChanges(s) : -1)
      return left(status[a.slug]) - left(status[b.slug])
    }
    case 'approved': {
      const ratio = (s: ReviewStatus | null | undefined): number => (s && s.total > 0 ? s.approved / s.total : -1)
      return ratio(status[a.slug]) - ratio(status[b.slug])
    }
    case 'comments':
      return (status[a.slug]?.openThreads ?? -1) - (status[b.slug]?.openThreads ?? -1)
    case 'pipeline': {
      const rank = (s: ReviewStatus | null | undefined): number => (s ? PIPELINE_BADNESS[s.pipeline] : -1)
      return rank(status[a.slug]) - rank(status[b.slug])
    }
    case 'lastOpened': {
      // A review never opened here comes after every opened one, ordered by the change time of review.json.
      if (!!a.openedAt !== !!b.openedAt) return a.openedAt ? 1 : -1 // ascending: opened first is "smaller" so desc puts it first
      return (a.openedAt ?? a.modifiedAt).localeCompare(b.openedAt ?? b.modifiedAt)
    }
  }
}

export function Home(props: {
  blocked: string | null
  /** True while the Prerequisites dialog is open over Home. The lists of changes stop polling until it closes. */
  paused?: boolean
  launch: LaunchRequest | null
  onLaunchUsed: () => void
  onOpenPrereq: () => void
  onOpenReview: (slug: string) => void
}): React.JSX.Element {
  const [reviews, setReviews] = useState<ReviewSummary[] | null>(null)
  // The sort, the search and the open tab are kept in the settings file, so the page opens as it was left.
  const [sort, setSort] = usePref(HOME, 'reviewsSort', (v) => parseSort(v, SORT_KEYS, DEFAULT_SORT) ?? DEFAULT_SORT)
  const [filter, setFilter] = usePref(HOME, 'reviewsSearch', (v) => parseText(v, ''))
  const [selected, setSelected] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [initial, setInitial] = useState<LaunchRequest | null>(null)
  const [autoCheck, setAutoCheck] = useState(false)
  const [addTo, setAddTo] = useState<LaunchRequest | null>(null)
  const [tab, setTab] = usePref(HOME, 'tab', (v) => parseChoice(v, TABS, 'reviews'))
  useNavField('homeTab', tab, (v) => setTab(parseChoice(v, TABS, 'reviews')))
  // The ticks of the two lists of changes are one selection, kept by url. It clears when the New review form closes.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const mine = useMine(tab !== 'reviews' && !props.paused)
  const toggle = (url: string): void =>
    setPicked((p) => {
      const next = new Set(p)
      if (!next.delete(url)) next.add(url)
      return next
    })
  // With changes ticked, the New review form opens with them. With none, it opens empty. Either way the reviewer fills in the name and the issues.
  // The button of the foot bar has a list of the existing reviews, to add the picked changes to one of them.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [menuOpen])
  const newReview = (): void => {
    setAutoCheck(false)
    setInitial(picked.size > 0 ? { id: '', mrs: [...picked], issues: [], title: '', specs: null, review: '' } : null)
    setShowNew(true)
  }
  // A request from outside adds to the review it names when that review exists, else it starts a new review.
  useEffect(() => {
    const request = props.launch
    if (!request || props.blocked) return
    props.onLaunchUsed()
    void (async () => {
      // The same ID means the same review: the request is merged into it.
      const slug = reviewWithId(request.id, await api.reviews.list())
      if (slug) setAddTo({ ...request, review: slug })
      else {
        setAutoCheck(true)
        setInitial(request)
        setShowNew(true)
      }
    })()
  }, [props.launch, props.blocked]) // eslint-disable-line react-hooks/exhaustive-deps
  const [deleting, setDeleting] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const filterRef = useRef<HTMLInputElement>(null)

  // The status of each review comes from the forges, so it arrives one review at a time, after the list. An old status stays on screen while a new one is read.
  const [statuses, setStatuses] = useState<StatusMap>({})
  const existing = useMemo(
    () => (reviews ?? []).filter((r) => !r.unreadable).sort((a, b) => (b.openedAt ?? b.modifiedAt).localeCompare(a.openedAt ?? a.modifiedAt)),
    [reviews]
  )
  const load = useCallback(async (force = false) => {
    const list = await api.reviews.list()
    setReviews(list)
    for (const r of list) {
      if (r.unreadable) continue
      void api.reviews
        .status(r.slug, force)
        .catch(() => null)
        .then((s) => setStatuses((old) => (s === null && old[r.slug] ? old : { ...old, [r.slug]: s })))
    }
  }, [])
  // The Reviews tab reads again every 2 minutes while it shows, and when the window gains focus. A poll asks for new reads, and a focus may use a read of the last 30 seconds.
  useEffect(() => {
    void load()
    if (tab !== 'reviews' || props.paused) return
    const poll = setInterval(() => void load(true), REVIEW_POLL_MS)
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(poll)
      window.removeEventListener('focus', onFocus)
    }
  }, [load, tab, props.paused])

  const rows = useMemo(() => {
    const text = filter.toLowerCase()
    const kept = (reviews ?? []).filter((r) => !text || reviewLabel(r.id, r.title).toLowerCase().includes(text))
    const sign = sort.dir === 'asc' ? 1 : -1
    // Equal values sort by slug ascending in either direction.
    return kept.sort((a, b) => compare(a, b, sort.key, statuses) * sign || collator.compare(a.slug, b.slug))
  }, [reviews, filter, sort, statuses])

  useEffect(() => {
    if (!selected || !rows.some((r) => r.slug === selected)) setSelected(rows[0]?.slug ?? null)
  }, [rows, selected])

  const head = (key: SortKey, label: string, right = false): React.JSX.Element => (
    <th className={right ? 'num' : ''}>
      <button className="link" onClick={() => setSort(sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' })}>
        {label}
        {sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )

  const open = (r: ReviewSummary): void => {
    if (!props.blocked && !r.unreadable) props.onOpenReview(r.slug)
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (tab !== 'reviews') return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      filterRef.current?.focus()
      return
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return
    const i = rows.findIndex((r) => r.slug === selected)
    if (e.key === 'ArrowDown') setSelected(rows[Math.min(rows.length - 1, i + 1)]?.slug ?? null)
    else if (e.key === 'ArrowUp') setSelected(rows[Math.max(0, i - 1)]?.slug ?? null)
    else if (e.key === 'Enter' && rows[i]) open(rows[i])
    else if (e.key === 'Delete' && rows[i]) setDeleting(rows[i].slug)
  }

  const total = reviews?.length ?? 0
  // The number on a tab. The two lists show it once they were read, because the app reads them only when a list tab shows or at the start.
  const tabCount = (key: 'reviews' | 'assigned' | 'reviewer'): number | null => {
    if (key === 'reviews') return reviews === null ? null : total
    if (!mine.data) return null
    return mine.data.items.filter((i) => i.roles.includes(key) && (i.state === 'opened' || i.state === 'draft')).length
  }
  const gate = props.blocked ? 'Fix the Prerequisites first' : undefined
  // One button on the three tabs. With nothing picked it sits in the tab bar. With changes picked it moves into the selection bar at the foot of the window.
  const startButton = (
    <div className="splitbtn" ref={menuRef}>
      <button className="primary" data-testid="new-review" disabled={!!props.blocked} title={gate} onClick={newReview}>
        {picked.size > 0 ? `Start review (${picked.size})` : 'Start review'}
      </button>
      {picked.size > 0 && existing.length > 0 && (
        <>
          <button
            className="primary caret"
            data-testid="new-review-menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Add the picked changes to an existing review"
            disabled={!!props.blocked}
            title={gate ?? 'Add the picked changes to an existing review'}
            onClick={() => setMenuOpen((o) => !o)}
          >
            ▾
          </button>
          {menuOpen && (
            <ul className="splitmenu" role="menu" data-testid="existing-reviews">
              <li className="muted small" role="presentation">
                Add {picked.size} {picked.size === 1 ? 'change' : 'changes'} to…
              </li>
              {existing.map((r) => (
                <li key={r.slug} role="none">
                  <button
                    role="menuitem"
                    data-testid="existing-review"
                    onClick={() => {
                      setMenuOpen(false)
                      setAddTo({ id: '', mrs: [...picked], issues: [], title: '', specs: null, review: r.slug })
                    }}
                  >
                    {reviewLabel(r.id, r.title)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )

  return (
    <div className="page wide" onKeyDown={onKey} tabIndex={0}>
      {props.blocked && (
        <div className="strip bad-strip" data-testid="blocked-strip">
          {props.blocked} is not ready, so reviews cannot open.
          <button onClick={props.onOpenPrereq}>Open Prerequisites</button>
        </div>
      )}
      <div className="tabbar">
        <div className="tabs" role="tablist">
          {(
            [
              ['reviews', 'Reviews'],
              ['assigned', 'Owned by me'],
              ['reviewer', 'I am the reviewer']
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              className={tab === key ? 'on' : ''}
              aria-selected={tab === key}
              data-testid={`home-tab-${key}`}
              onClick={() => setTab(key)}
            >
              {label}
              {tabCount(key) !== null && (
                <span className="tabcount" data-testid={`home-count-${key}`} title={key === 'reviews' ? 'Reviews' : 'Open and draft changes'}>
                  {tabCount(key)}
                </span>
              )}
            </button>
          ))}
        </div>
        {tab === 'reviews' && total > 0 && (
          <input
            ref={filterRef}
            className="tabfilter"
            aria-label="Filter reviews"
            placeholder="Filter reviews"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
          />
        )}
        {picked.size === 0 && startButton}
      </div>
      {tab !== 'reviews' && (
        <MineList
          role={tab}
          mine={mine}
          picked={picked}
          onToggle={toggle}
          blocked={props.blocked}
          onOpenPrereq={props.onOpenPrereq}
          reviews={reviews ?? []}
          onOpenReview={props.onOpenReview}
        />
      )}
      {tab === 'reviews' && (
        <>
          {reviews === null && (
            <p className="muted" data-testid="review-loading">
              Reading reviews…
            </p>
          )}

          {reviews !== null && total === 0 && (
            <div className="empty">
              <p>No reviews yet.</p>
              <p className="muted">Create a review from the change requests of an issue.</p>
            </div>
          )}

          {total > 0 && (
            <>
              <div className="reviewgrid">
                <div className="reviewlist">
                  <table className="reviews">
                    <thead>
                      <tr>
                        {head('title', 'Name')}
                        {head('issues', 'Issues', true)}
                        {head('lastOpened', 'Last opened')}
                        {head('state', 'Changes')}
                        {head('approved', 'Approved')}
                        {head('comments', 'Comments')}
                        {head('pipeline', 'Pipelines')}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr
                          key={r.slug}
                          data-testid={`review-${r.slug}`}
                          className={r.slug === selected ? 'selected' : ''}
                          onClick={() => setSelected(r.slug)}
                          onDoubleClick={() => open(r)}
                        >
                          <td className={r.unreadable ? 'bad-text' : 'cut strong'} title={r.unreadable ? undefined : reviewLabelTip(r.id, r.title)}>
                            {r.unreadable ? 'Unreadable review.json' : reviewLabel(r.id, r.title)}
                          </td>
                          <td className="num">{r.issueCount ?? '–'}</td>
                          <td title={r.openedAt ? when(r.openedAt) : `Last changed ${when(r.modifiedAt)}`}>
                            {r.openedAt ? relativeTime(r.openedAt) : <span className="muted">Never opened here</span>}
                          </td>
                          <StatusCells status={r.unreadable ? null : statuses[r.slug]} />
                          <td className="rowactions">
                            <button
                              disabled={!!props.blocked || r.unreadable}
                              title={r.unreadable ? 'review.json cannot be read' : gate}
                              onClick={() => open(r)}
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ReviewPreview
                  review={rows.find((r) => r.slug === selected) ?? null}
                  status={selected ? statuses[selected] : undefined}
                  blockedTitle={gate}
                  onOpen={open}
                  onDelete={setDeleting}
                />
              </div>
              {rows.length === 0 && (
                <div className="empty">
                  <p>No review matches "{filter}".</p>
                  <button onClick={() => setFilter('')}>Clear filter</button>
                </div>
              )}
              <p className="muted" data-testid="showing">
                Showing {rows.length} of {total} {total === 1 ? 'review' : 'reviews'}
              </p>
            </>
          )}
        </>
      )}

      {picked.size > 0 && (
        <div className="selbar" data-testid="selection-bar">
          <strong>
            {picked.size} {picked.size === 1 ? 'change' : 'changes'} selected
          </strong>
          {startButton}
          <button className="link" data-testid="clear-picks" onClick={() => setPicked(new Set())}>
            Clear
          </button>
        </div>
      )}

      {addTo && (
        <AddToReview
          request={addTo}
          label={(() => {
            const r = (reviews ?? []).find((x) => x.slug === addTo.review)
            return r ? reviewLabel(r.id, r.title) : addTo.review
          })()}
          onClose={() => setAddTo(null)}
          onDone={(slug) => {
            setAddTo(null)
            setPicked(new Set())
            void load()
            props.onOpenReview(slug)
          }}
        />
      )}
      {showNew && (
        <NewReview
          initial={initial}
          autoCheck={autoCheck}
          onClose={() => {
            setShowNew(false)
            setInitial(null)
            setPicked(new Set())
          }}
          onCreated={(slug) => {
            setShowNew(false)
            setPicked(new Set())
            void load()
            props.onOpenReview(slug)
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          slug={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setToast(`Moved ${deleting} to the trash.`)
            setDeleting(null)
            void load()
            setTimeout(() => setToast(null), 6000)
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}

/** The states of the Changes cell, in the order that it shows them. */
const STATE_WORDS = [
  ['opened', 'open'],
  ['draft', 'draft'],
  ['merged', 'merged'],
  ['closed', 'closed']
] as const

/** The states of the changes of one review: an icon, the number and the word. A done review says all merged in place of its merged pill. */
function StatePills(props: { states: Record<MrStateKey, number>; done: boolean }): React.JSX.Element {
  return (
    <>
      {props.done && (
        <span className="ok-text strong alldone">
          <StateIcon kind="merged" />
          all merged
        </span>
      )}
      {STATE_WORDS.filter(([k]) => props.states[k] > 0 && !(props.done && k === 'merged')).map(([k, word]) => (
        <span key={k} className={`statepill ${k}`}>
          <StateIcon kind={k} />
          {props.states[k]} {word}
        </span>
      ))}
    </>
  )
}

/** The Changes, Approved, Comments and Pipelines cells of a review row. `undefined` is a status that is still read, and `null` one that could not be read. */
function StatusCells(props: { status: ReviewStatus | null | undefined }): React.JSX.Element {
  const s = props.status
  if (s === undefined) {
    return (
      <>
        <td className="muted">…</td>
        <td className="muted">…</td>
        <td className="muted">…</td>
        <td className="muted">…</td>
      </>
    )
  }
  if (s === null) {
    return (
      <>
        <td className="muted" title="The changes could not be read">
          –
        </td>
        <td className="muted">–</td>
        <td className="muted">–</td>
        <td className="muted">–</td>
      </>
    )
  }
  const partial = s.unread > 0 ? ` ${s.unread} of the changes could not be read, so the numbers cover the others.` : ''
  const allApproved = s.total > 0 && s.approved === s.total
  const read = s.states.opened + s.states.draft + s.states.merged + s.states.closed
  // A review is done when no change is open or draft any more and at least one is merged. Then one green word says so, and a closed change still shows after it.
  const done = pendingChanges(s) === 0 && s.states.merged > 0
  const words = STATE_WORDS.filter(([k]) => s.states[k] > 0).map(([k, word]) => `${s.states[k]} ${word}`)
  return (
    <>
      <td data-testid="status-states" title={`${words.join(', ') || 'No changes'}.${partial}`}>
        {read === 0 ? (
          <span className="muted">–</span>
        ) : (
          <span className="statepills">
            <StatePills states={s.states} done={done} />
          </span>
        )}
      </td>
      <td
        className={allApproved ? 'ok-text' : ''}
        data-testid="status-approved"
        title={`${s.approved} of ${s.total} changes are approved or merged.${partial}`}
      >
        {s.total === 0 ? '–' : `${s.approved} of ${s.total}`}
      </td>
      <td className={s.openThreads > 0 ? 'warn-text' : 'muted'} data-testid="status-comments" title={`${s.openThreads} open comment threads.${partial}`}>
        {s.openThreads > 0 ? `${s.openThreads} open` : 'none open'}
      </td>
      <td
        data-testid="status-pipeline"
        title={s.failing > 0 ? `${s.failing} pipeline${s.failing === 1 ? '' : 's'} failing.${partial}` : `Pipelines: ${s.pipeline}.${partial}`}
      >
        {s.pipeline === 'failed' && <span className="bad-text">{s.failing} failing</span>}
        {s.pipeline === 'running' && <span className="warn-text">running</span>}
        {s.pipeline === 'passed' && <span className="ok-text">all green</span>}
        {s.pipeline === 'none' && <span className="muted">–</span>}
      </td>
    </>
  )
}

function DeleteDialog(props: { slug: string; onClose: () => void; onDeleted: () => void }): React.JSX.Element {
  const [info, setInfo] = useState<{ path: string; pending: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.reviews.deleteInfo(props.slug).then((r) => (r.ok ? setInfo(r.value) : setError(r.error)))
  }, [props.slug])

  const del = async (): Promise<void> => {
    setBusy(true)
    const r = await api.reviews.delete(props.slug)
    setBusy(false)
    if (r.ok) props.onDeleted()
    else setError(r.error)
  }

  const needsCheck = !!info && info.pending > 0
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={`Delete review ${props.slug}?`}>
      <div className="modal narrow">
        <h2>Delete review {props.slug}?</h2>
        {info && (
          <>
            <p>This deletes the folder below and everything in it.</p>
            <pre className="mono-box">{info.path}</pre>
            <p className="muted">
              It holds the pending comments, the Summarised page and the Claude results of this review. Comments already posted stay where they are. Your repos
              and Jira are not touched.
            </p>
            {needsCheck && (
              <>
                <p className="bad-text">
                  {info.pending} pending {info.pending === 1 ? 'comment' : 'comments'} will be lost.
                </p>
                <label>
                  <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} /> I understand that these comments are lost.
                </label>
              </>
            )}
          </>
        )}
        {error && (
          <p className="bad-text" data-testid="delete-error">
            {error}
          </p>
        )}
        <footer>
          <span className="grow" />
          <button autoFocus onClick={props.onClose}>
            Cancel
          </button>
          <button className="danger" disabled={!info || busy || (needsCheck && !understood)} onClick={() => void del()}>
            Delete review
          </button>
        </footer>
      </div>
    </div>
  )
}

/** The panel at the right of the Reviews list. It shows the selected review and holds the actions that must not be one click away in every row. */
function ReviewPreview(props: {
  review: ReviewSummary | null
  status: ReviewStatus | null | undefined
  blockedTitle: string | undefined
  onOpen: (r: ReviewSummary) => void
  onDelete: (slug: string) => void
}): React.JSX.Element | null {
  const r = props.review
  if (!r) return null
  const s = props.status
  const done = !!s && pendingChanges(s) === 0 && s.states.merged > 0
  return (
    <aside className="reviewpreview" data-testid="review-preview" aria-label="Selected review">
      <h2 className="cut-wrap">{r.unreadable ? 'Unreadable review.json' : r.id}</h2>
      {!r.unreadable && r.title && <p className="muted">{r.title}</p>}
      {!r.unreadable && (
        <dl>
          <dt>Issues</dt>
          <dd>{r.issueCount ?? '–'}</dd>
          <dt>State</dt>
          <dd>
            {s === undefined && <span className="muted">…</span>}
            {s === null && <span className="muted">Could not be read</span>}
            {s && (
              <span className="statepills">
                <StatePills states={s.states} done={done} />
                {STATE_WORDS.every(([k]) => s.states[k] === 0) && <span className="muted">–</span>}
              </span>
            )}
          </dd>
          <dt>Approved</dt>
          <dd>{s ? `${s.approved} of ${s.total}` : '–'}</dd>
          <dt>Comments</dt>
          <dd className={s && s.openThreads > 0 ? 'warn-text' : 'muted'}>{s ? (s.openThreads > 0 ? `${s.openThreads} open` : 'none open') : '–'}</dd>
          <dt>Pipelines</dt>
          <dd>
            {s?.pipeline === 'failed' && <span className="bad-text">{s.failing} failing</span>}
            {s?.pipeline === 'running' && <span className="warn-text">running</span>}
            {s?.pipeline === 'passed' && <span className="ok-text">all green</span>}
            {(!s || s.pipeline === 'none') && <span className="muted">–</span>}
          </dd>
          <dt>Changes</dt>
          <dd>
            <ul className="linklist" data-testid="preview-changes">
              {r.changeLinks.length === 0 && <li className="muted">–</li>}
              {r.changeLinks.map((c) => (
                <li key={`${c.label}|${c.localIid ?? ''}`}>
                  {c.url ? (
                    <a
                      href={c.url}
                      data-link
                      title={c.url}
                      className="mono"
                      onClick={(e) => (e.preventDefault(), void api.system.openExternal(c.url as string))}
                    >
                      {c.label}
                    </a>
                  ) : (
                    <button
                      className="link mono"
                      title={`Show ${c.tip} in the file manager`}
                      onClick={() => void api.reviews.revealLocal(r.slug, c.localIid as number)}
                    >
                      {c.label}
                    </button>
                  )}
                  {c.localIid !== null && <span className="muted small"> local</span>}
                </li>
              ))}
            </ul>
          </dd>
          <dt>Jira</dt>
          <dd>
            <ul className="linklist" data-testid="preview-issues">
              {r.issueLinks.length === 0 && <li className="muted">–</li>}
              {r.issueLinks.map((i) => (
                <li key={i.key}>
                  {i.url ? (
                    <a
                      href={i.url}
                      data-link
                      title={i.url}
                      className="mono"
                      onClick={(e) => (e.preventDefault(), void api.system.openExternal(i.url as string))}
                    >
                      {i.key}
                    </a>
                  ) : (
                    <span className="mono" title={i.file ? 'A spec file of the review' : 'No Jira access is saved, so there is no link'}>
                      {i.key}
                    </span>
                  )}
                  {i.file && <span className="muted small"> spec file</span>}
                </li>
              ))}
            </ul>
          </dd>
          <dt>Opened</dt>
          <dd title={r.openedAt ? fullDateTime(r.openedAt) : undefined}>
            {r.openedAt ? relativeTime(r.openedAt) : <span className="muted">Never opened here</span>}
          </dd>
        </dl>
      )}
      <div className="rowactions">
        <button className="primary" disabled={!!props.blockedTitle || r.unreadable} title={props.blockedTitle} onClick={() => props.onOpen(r)}>
          Open review
        </button>
        <button className="danger" aria-label={`Delete review ${r.slug}`} onClick={() => props.onDelete(r.slug)}>
          Delete…
        </button>
      </div>
    </aside>
  )
}
