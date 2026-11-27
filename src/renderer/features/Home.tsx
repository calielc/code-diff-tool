import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SummarisedState, ReviewSummary } from '@shared/review'
import type { LaunchRequest } from '@shared/launch'
import { parseChoice, parseFlags, parseSort, parseText } from '@shared/view-prefs'
import { api } from '../api'
import { HOME, usePref } from '../prefs'
import { AddToReview } from './AddToReview'
import { NewReview } from './NewReview'
import { MineList } from './MineList'
import { useMine } from './useMine'

type Tab = 'reviews' | 'assigned' | 'reviewer'
type SortKey = 'title' | 'mrs' | 'issues' | 'lastOpened' | 'summarised'
const SORT_KEYS: SortKey[] = ['title', 'mrs', 'issues', 'lastOpened', 'summarised']
const DEFAULT_SORT: { key: SortKey; dir: 'asc' | 'desc' } = { key: 'lastOpened', dir: 'desc' }
const TABS: Tab[] = ['reviews', 'assigned', 'reviewer']

const SUMMARISED_LABEL: Record<SummarisedState, string> = { writing: 'Writing…', failed: 'Failed', ready: 'Ready', 'not-written': 'Not written' }
const ALL_SUMMARISED: Record<SummarisedState, boolean> = { writing: true, failed: true, ready: true, 'not-written': true }
const SUMMARISED_ORDER: SummarisedState[] = ['writing', 'failed', 'ready', 'not-written']
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) // PROJ-2 before PROJ-10

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function compare(a: ReviewSummary, b: ReviewSummary, key: SortKey): number {
  switch (key) {
    case 'title':
      return collator.compare(a.title ?? a.slug, b.title ?? b.slug)
    case 'mrs':
      return (a.mrCount ?? -1) - (b.mrCount ?? -1)
    case 'issues':
      return (a.issueCount ?? -1) - (b.issueCount ?? -1)
    case 'summarised':
      return SUMMARISED_ORDER.indexOf(a.summarised) - SUMMARISED_ORDER.indexOf(b.summarised)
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
  // The sort, the search, the Summarised pills and the open tab are kept in the settings file, so the page opens as it was left.
  const [sort, setSort] = usePref(HOME, 'reviewsSort', (v) => parseSort(v, SORT_KEYS, DEFAULT_SORT) ?? DEFAULT_SORT)
  const [filter, setFilter] = usePref(HOME, 'reviewsSearch', (v) => parseText(v, ''))
  const [summarised, setSummarised] = usePref(HOME, 'reviewsSummarised', (v) => parseFlags(v, ALL_SUMMARISED))
  const [selected, setSelected] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [initial, setInitial] = useState<LaunchRequest | null>(null)
  const [autoCheck, setAutoCheck] = useState(false)
  const [addTo, setAddTo] = useState<LaunchRequest | null>(null)
  const [tab, setTab] = usePref(HOME, 'tab', (v) => parseChoice(v, TABS, 'reviews'))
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
  const newReview = (): void => {
    setAutoCheck(false)
    setInitial(picked.size > 0 ? { mrs: [...picked], issues: [], title: '', review: '' } : null)
    setShowNew(true)
  }
  // A request from outside adds to the review it names when that review exists, else it starts a new review.
  useEffect(() => {
    const request = props.launch
    if (!request || props.blocked) return
    props.onLaunchUsed()
    void (async () => {
      const exists = request.review !== '' && (await api.reviews.list()).some((r) => r.slug === request.review)
      if (exists) setAddTo(request)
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

  const load = useCallback(async () => setReviews(await api.reviews.list()), [])
  useEffect(() => {
    void load()
    window.addEventListener('focus', load) // read again when the window gains focus
    return () => window.removeEventListener('focus', load)
  }, [load])

  const rows = useMemo(() => {
    const text = filter.toLowerCase()
    const kept = (reviews ?? []).filter((r) => summarised[r.summarised] && (!text || (r.title ?? r.slug).toLowerCase().includes(text)))
    const sign = sort.dir === 'asc' ? 1 : -1
    // Equal values sort by slug ascending in either direction.
    return kept.sort((a, b) => compare(a, b, sort.key) * sign || collator.compare(a.slug, b.slug))
  }, [reviews, filter, summarised, sort])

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
  const gate = props.blocked ? 'Fix the Prerequisites first' : undefined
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
            </button>
          ))}
        </div>
        <button className="primary" data-testid="new-review" disabled={!!props.blocked} title={gate} onClick={newReview}>
          {picked.size > 0 ? `New review (${picked.size})` : 'New review'}
        </button>
      </div>
      {tab !== 'reviews' && <MineList role={tab} mine={mine} picked={picked} onToggle={toggle} blocked={props.blocked} onOpenPrereq={props.onOpenPrereq} />}
      {tab === 'reviews' && (
        <>
          <header>
            <h1>Reviews</h1>
            {total > 0 && (
              <>
                <input
                  ref={filterRef}
                  aria-label="Filter reviews"
                  placeholder="Filter reviews"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
                />
              </>
            )}
          </header>
          <p className="muted" data-testid="review-count">
            {reviews === null ? 'Reading reviews…' : `${total} ${total === 1 ? 'review' : 'reviews'}`}
          </p>

          {reviews !== null && total === 0 && (
            <div className="empty">
              <p>No reviews yet.</p>
              <p className="muted">Create a review from the change requests of an issue.</p>
              <button className="primary" disabled={!!props.blocked} title={gate} onClick={newReview}>
                New review
              </button>
            </div>
          )}

          {total > 0 && (
            <>
              <div className="mrtools reviewtools">
                <div className="seg toggles" role="group" aria-label="Show reviews by summarised state">
                  {SUMMARISED_ORDER.map((k) => (
                    <button
                      key={k}
                      className={summarised[k] ? 'on' : ''}
                      aria-pressed={summarised[k]}
                      title={`Show or hide the reviews that are ${SUMMARISED_LABEL[k].toLowerCase().replace('…', '')}`}
                      onClick={() => setSummarised({ ...summarised, [k]: !summarised[k] })}
                    >
                      {SUMMARISED_LABEL[k]} <small>{(reviews ?? []).filter((r) => r.summarised === k).length}</small>
                    </button>
                  ))}
                </div>
              </div>
              <table className="reviews">
                <thead>
                  <tr>
                    {head('title', 'Name')}
                    {head('mrs', 'Change requests', true)}
                    {head('issues', 'Issues', true)}
                    {head('lastOpened', 'Last opened')}
                    {head('summarised', 'Summarised')}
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
                      <td className={r.unreadable ? 'bad-text' : 'cut strong'} title={r.title ?? r.slug}>
                        {r.unreadable ? 'Unreadable review.json' : (r.title ?? r.slug)}
                      </td>
                      <td className="num">{r.mrCount ?? '–'}</td>
                      <td className="num">{r.issueCount ?? '–'}</td>
                      <td title={r.openedAt ?? `Last changed ${when(r.modifiedAt)}`}>
                        {r.openedAt ? when(r.openedAt) : <span className="muted">Never opened here</span>}
                      </td>
                      <td>
                        <span className={`summ ${r.summarised}`}>{SUMMARISED_LABEL[r.summarised]}</span>
                      </td>
                      <td className="rowactions">
                        <button disabled={!!props.blocked || r.unreadable} title={r.unreadable ? 'review.json cannot be read' : gate} onClick={() => open(r)}>
                          Open
                        </button>
                        <button aria-label={`Delete review ${r.slug}`} onClick={() => setDeleting(r.slug)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && (
                <div className="empty">
                  <p>No review matches "{filter}".</p>
                  <button
                    onClick={() => {
                      setFilter('')
                      setSummarised(ALL_SUMMARISED)
                    }}
                  >
                    Clear filter
                  </button>
                </div>
              )}
              <p className="muted" data-testid="showing">
                Showing {rows.length} of {total} {total === 1 ? 'review' : 'reviews'}
              </p>
            </>
          )}
        </>
      )}

      {addTo && (
        <AddToReview
          request={addTo}
          onClose={() => setAddTo(null)}
          onDone={(slug) => {
            setAddTo(null)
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
