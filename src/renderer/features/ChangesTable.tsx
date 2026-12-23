import { cloneElement, Fragment, useState } from 'react'
import { approvalCounts, groupTree, stateCounts, toggleMode, type ChangeRow, type ReviewRef, type RowGroup, type RowGroupMode } from '@shared/mr-rows'
import {
  commentsCell,
  compareValues,
  formatMrDate,
  mrSortValue,
  mrStateKey,
  pipelineStages,
  stackInfo,
  stateActions,
  updatedFilterKey,
  DEFAULT_UPDATED_FILTER,
  UPDATED_FILTER_KEYS,
  type UpdatedFilterKey,
  yourReview,
  type MrFilters,
  type MrSortKey,
  type MrSortRow,
  type MrStateKey,
  type StackInfo
} from '@shared/mr-table'
import { parseChangeUrl } from '@shared/provider'
import { branchStatus } from '@shared/review'
import { api } from '../api'
import { Avatar, StateIcon, type StateIconKind } from './ui'

const UPDATED_FILTER_TEXT: Record<UpdatedFilterKey, { label: string; title: string }> = {
  today: { label: 'Today', title: 'Show or hide the change requests updated in the last 36 hours' },
  days: { label: 'Past few days', title: 'Show or hide the change requests updated from 36 hours to 7 days ago' },
  older: { label: 'Everything else', title: 'Show or hide the change requests updated more than 7 days ago' }
}

export const STATE_TEXT: Record<MrStateKey, string> = { draft: 'Draft', opened: 'Open', merged: 'Merged', closed: 'Closed' }

export type RowAction = 'approve' | 'revoke' | 'mark-ready' | 'mark-draft' | 'reopen'
export interface RowError {
  action: RowAction
  message: string
}
export interface TableSort {
  key: MrSortKey
  dir: 'asc' | 'desc'
}

const BUSY_TEXT: Record<RowAction, string> = {
  approve: 'Approving…',
  revoke: 'Revoking…',
  'mark-ready': 'Marking as ready…',
  'mark-draft': 'Marking as draft…',
  reopen: 'Reopening…'
}
const REVIEW_LABEL = { submit: 'Submit review', approve: 'Approve', revoke: 'Revoke approval' } as const
const STAGE_GLYPH: Record<string, string> = { success: '✓', failed: '✕', warning: '!', running: '▶', pending: '…', canceled: '⊘', skipped: '»', manual: '▷' }
const GROUP_MODES: [RowGroupMode, string][] = [
  ['none', 'No group'],
  ['repo', 'Repository'],
  ['state', 'State'],
  ['approval', 'Approval'],
  ['updated', 'Updated'],
  ['review', 'In review']
]
/** Small icons of the state actions. Ready is a circle with a check, draft is a pencil on a dashed circle. */
const ACTION_ICON: Record<'mark-ready' | 'mark-draft', React.JSX.Element> = {
  'mark-ready': (
    <svg className="ico ico-ready" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" data-testid="icon-mark-ready">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.2 8.3l2 2 3.7-4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  'mark-draft': (
    <svg className="ico ico-draft" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" data-testid="icon-mark-draft">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="2.2 2" />
      <path d="M5.4 10.8l.5-2 3.6-3.6 1.5 1.5-3.6 3.6z" fill="currentColor" />
    </svg>
  )
}

/** One icon of the State cell. The text is its tooltip and its name, and the state also keeps its word in the page as hidden text. */
function StateMark(props: { kind: StateIconKind; className: string; text: string; word?: string }): React.JSX.Element {
  return (
    <span className={props.className} role="img" aria-label={props.text} title={props.text}>
      <StateIcon kind={props.kind} />
      {props.word && <span className="vhidden">{props.word}</span>}
    </span>
  )
}

interface CellContext {
  stacks: Record<string, StackInfo>
  busy: Record<string, RowAction>
  errors: Record<string, RowError>
  onAction?: (row: ChangeRow, action: RowAction) => void
  onSubmit?: (row: ChangeRow) => void
}

interface ColumnDef {
  key: MrSortKey
  header: string
  label: string
  cell: (row: ChangeRow, ctx: CellContext) => React.JSX.Element
}

const PLACEHOLDER = (
  <span className="muted" title="Loading">
    …
  </span>
)
/** The cell of a value that only a snapshot has: the placeholder while the read is open, a dash when the read failed. */
const waiting = (row: ChangeRow): React.JSX.Element => <td>{row.stub?.failed ? '–' : PLACEHOLDER}</td>
const authorOf = (row: ChangeRow): string | null => row.snapshot?.info.author ?? row.stub?.author ?? null
const isGithub = (row: ChangeRow): boolean => parseChangeUrl(row.url)?.provider === 'github'
/** A GitHub list gives no reviewers until the snapshot answers, so a stub waits with its approvers. */
const reviewersOf = (row: ChangeRow): string[] | null =>
  row.snapshot ? row.snapshot.info.reviewers : row.stub && !(isGithub(row) && row.stub.approvedBy === null) ? row.stub.reviewers : null
const approvedByOf = (row: ChangeRow): string[] | null => (row.snapshot ? row.snapshot.approvals.approvedBy : (row.stub?.approvedBy ?? null))

function openOutside(e: React.MouseEvent, url: string): void {
  e.preventDefault()
  e.stopPropagation()
  void api.system.openExternal(url)
}

function reviewOf(row: ChangeRow): ReturnType<typeof yourReview> | null {
  const s = row.snapshot
  if (!s) return null
  return yourReview({
    state: s.info.state,
    draft: s.info.draft,
    author: s.info.author,
    viewer: row.viewer,
    viewerState: s.viewerState,
    userCanApprove: s.approvals.userCanApprove,
    userHasApproved: s.approvals.userHasApproved
  })
}

/** The most circles that one cell shows, on two lines of seven. With more people, the last circle is a count, and its tooltip names the rest. */
const MAX_AVATARS = 14
/** The width that each circle adds to a line, and the space before the first one. Circles overlap. */
const AVATAR_STEP = 16
const AVATAR_LEAD = 6

function People(props: { users: string[] | null; row: ChangeRow; testId?: string; className?: string }): React.JSX.Element {
  const users = props.users
  const shown = users && users.length > MAX_AVATARS ? users.slice(0, MAX_AVATARS - 1) : (users ?? [])
  const rest = (users ?? []).slice(shown.length)
  const restNames = rest.map((u) => `${props.row.people[u]?.name || u} (@${u})${u === props.row.viewer ? ', you' : ''}`).join('\n')
  return (
    <td className={props.className} data-testid={props.testId}>
      {users === null ? (
        PLACEHOLDER
      ) : users.length === 0 ? (
        '–'
      ) : (
        <div className="avatars" style={{ minWidth: AVATAR_LEAD + AVATAR_STEP * Math.ceil((shown.length + (rest.length > 0 ? 1 : 0)) / 2) }}>
          {shown.map((u) => (
            <Avatar key={u} user={u} people={props.row.people} viewer={props.row.viewer} />
          ))}
          {rest.length > 0 && (
            <span className="avatar more" title={restNames} role="img" aria-label={`${rest.length} more: ${restNames}`}>
              +{rest.length}
            </span>
          )}
        </div>
      )}
    </td>
  )
}

const dateCell = (iso: string | null): React.JSX.Element => {
  const d = formatMrDate(iso)
  return (
    <td className="small muted" title={d.title}>
      {d.text}
    </td>
  )
}
const snapshotOnly = (row: ChangeRow, render: (s: NonNullable<ChangeRow['snapshot']>) => React.JSX.Element): React.JSX.Element =>
  row.snapshot ? render(row.snapshot) : waiting(row)

/** The columns, left to right. The order here is the order on the screen. */
const COLUMN_DEFS: ColumnDef[] = [
  {
    key: 'repo',
    header: 'Repository',
    label: 'repository',
    cell: (row) => (
      <td className="mono muted small" title={row.repo}>
        {row.repo}
      </td>
    )
  },
  {
    key: 'mr',
    header: 'Change request',
    label: 'Change request number',
    cell: (row) => (
      <td className="mono strong">
        <a href={row.url} title={row.url} onClick={(e) => openOutside(e, row.url)}>
          {isGithub(row) ? '#' : '!'}
          {row.iid}
        </a>
      </td>
    )
  },
  {
    key: 'stack',
    header: 'Stack',
    label: 'stack',
    cell: (row, ctx) => {
      if (!row.snapshot) return waiting(row)
      const stack = ctx.stacks[row.id]
      return (
        <td>
          {stack?.pill ? (
            <span className="stackpill" title={stack.tooltip ?? undefined}>
              {stack.pill}
            </span>
          ) : (
            '–'
          )}
        </td>
      )
    }
  },
  {
    key: 'title',
    header: 'Title',
    label: 'title',
    cell: (row) => {
      const branch = row.snapshot ? branchStatus(row.snapshot.info) : null
      return (
        <td className="titlecell">
          <div>{row.title}</div>
          {row.snapshot && (
            <div className="mono muted small branchline">
              <span className="branches" title={`${row.snapshot.info.sourceBranch} → ${row.snapshot.info.targetBranch}`}>
                <span className="source">{row.snapshot.info.sourceBranch}</span>
                <span className="target"> → {row.snapshot.info.targetBranch}</span>
              </span>
              {branch && (branch.kind === 'level' || branch.kind === 'behind') && (
                <span className={`branchbadge ${branch.kind}`} data-testid={`branch-${row.id}`} data-kind={branch.kind} title={branch.title}>
                  {branch.label}
                </span>
              )}
            </div>
          )}
        </td>
      )
    }
  },
  {
    key: 'pipeline',
    header: 'Pipeline',
    label: 'pipeline',
    cell: (row) =>
      snapshotOnly(row, (s) => {
        const p = s.info.pipeline
        if (!p) return <td>–</td>
        return (
          <td>
            <div className="pipeline">
              {p.url ? (
                <a className={`pipechip ${p.status}`} href={p.url} onClick={(e) => openOutside(e, p.url!)}>
                  {p.status}
                </a>
              ) : (
                <span className={`pipechip ${p.status}`}>{p.status}</span>
              )}
              <span className="pipestages">
                {pipelineStages(s.jobs).map((st) => (
                  <button
                    key={st.stage}
                    className={`stage ${st.status}`}
                    aria-label={st.ariaLabel}
                    title={st.tooltip}
                    disabled={!st.url}
                    data-link={st.url || undefined}
                    onClick={() => void api.system.openExternal(st.url!)}
                  >
                    {STAGE_GLYPH[st.status] ?? '•'}
                  </button>
                ))}
              </span>
            </div>
          </td>
        )
      })
  },
  {
    key: 'author',
    header: 'Author',
    label: 'author',
    cell: (row) => {
      const author = authorOf(row)
      return <People users={author === null ? null : [author]} row={row} />
    }
  },
  { key: 'reviewers', header: 'Reviewers', label: 'reviewers', cell: (row) => <People users={reviewersOf(row)} row={row} testId={`reviewers-${row.id}`} /> },
  { key: 'approved', header: 'Approved by', label: 'approvals', cell: (row) => <People users={approvedByOf(row)} row={row} testId={`approvals-${row.id}`} /> },
  {
    key: 'review',
    header: 'Your review',
    label: 'your review',
    cell: (row, ctx) => {
      const review = reviewOf(row)
      if (!review) return waiting(row)
      const busy = ctx.busy[row.id]
      const error = ctx.errors[row.id]
      const mine = busy === 'approve' || busy === 'revoke'
      const shownError = error && (error.action === 'approve' || error.action === 'revoke') ? error : null
      const author = row.snapshot?.info.author ?? null
      const marks =
        author === null || !ctx.onAction
          ? []
          : stateActions({ state: row.state, draft: row.draft, author, viewer: row.viewer, viewerState: null, userCanApprove: false, userHasApproved: false })
      const markBusy = busy === 'mark-ready' || busy === 'mark-draft' || busy === 'reopen'
      const markError = error && (error.action === 'mark-ready' || error.action === 'mark-draft' || error.action === 'reopen') ? error : null
      return (
        <td data-testid={`yourreview-${row.id}`}>
          <div className="yourreview">
            {markBusy ? (
              <span>
                <span className="spin">◐ </span>
                {BUSY_TEXT[busy]}
              </span>
            ) : mine ? (
              <span>
                <span className="spin">◐ </span>
                {BUSY_TEXT[busy]}
              </span>
            ) : (
              <>
                <span className={review.tone} title={review.tooltip ?? undefined}>
                  {review.text}
                </span>
                <span className="actions">
                  {review.actions.flatMap((a) =>
                    (a === 'submit' && ctx.onSubmit) || ((a === 'approve' || a === 'revoke') && ctx.onAction)
                      ? [
                          <button
                            key={a}
                            className={a === 'submit' ? 'primary' : ''}
                            data-testid={a === 'submit' ? `submit-${row.id}` : undefined}
                            onClick={() => (a === 'submit' ? ctx.onSubmit?.(row) : ctx.onAction?.(row, a))}
                          >
                            {REVIEW_LABEL[a]}
                          </button>
                        ]
                      : []
                  )}
                </span>
                {marks.length > 0 && (
                  <span className="actions">
                    {marks.map((a) => (
                      <button
                        key={a}
                        className="markbtn"
                        title={
                          a === 'mark-ready'
                            ? 'Removes the Draft prefix from the title'
                            : a === 'reopen'
                              ? 'Opens this change again'
                              : 'Adds Draft: to the title'
                        }
                        onClick={() => ctx.onAction?.(row, a as RowAction)}
                      >
                        {a !== 'reopen' && ACTION_ICON[a as 'mark-ready' | 'mark-draft']}
                        {a === 'mark-ready' ? 'Mark as ready' : a === 'reopen' ? 'Reopen' : 'Mark as draft'}
                      </button>
                    ))}
                  </span>
                )}
                {shownError && <span className="err">{shownError.message}</span>}
                {markError && <span className="err">{markError.message}</span>}
              </>
            )}
          </div>
        </td>
      )
    }
  },
  {
    key: 'comments',
    header: 'Comments',
    label: 'threads',
    cell: (row) =>
      snapshotOnly(row, (s) => {
        const comments = commentsCell(s.threads, row.drafts)
        return (
          <td className="small commentscell" title={comments.segments.length === 0 ? undefined : (comments.chipTitle ?? undefined)}>
            {comments.segments.length > 0 ? (
              <span className="cbar" role="img" aria-label={comments.chipTitle ?? undefined}>
                💬
                <span className="cbar-track">
                  {(['file', 'root'] as const).map((place) => {
                    const group = comments.segments.filter((seg) => seg.key.startsWith(place))
                    if (group.length === 0) return null
                    return (
                      <span key={place} className="cgroup" style={{ flexGrow: group.reduce((n, seg) => n + seg.count, 0) }}>
                        {group.map((seg) => (
                          <span key={seg.key} className={`cseg ${seg.key}`} style={{ flexGrow: seg.count }} title={seg.title}>
                            {seg.count}
                          </span>
                        ))}
                      </span>
                    )
                  })}
                </span>
              </span>
            ) : (
              <span className="muted">–</span>
            )}
            {comments.drafts && (
              <>
                {' · '}
                <span className="tdrafts" title={comments.drafts.title}>
                  {comments.drafts.count}
                </span>{' '}
                <span className="muted">{comments.drafts.label}</span>
              </>
            )}
          </td>
        )
      })
  },
  { key: 'created', header: 'Created', label: 'creation time', cell: (row) => (row.snapshot ? dateCell(row.snapshot.info.createdAt) : waiting(row)) },
  { key: 'updated', header: 'Updated', label: 'last update', cell: (row) => dateCell(row.snapshot?.info.updatedAt ?? row.updatedAt) },
  { key: 'merged', header: 'Merged', label: 'merge time', cell: (row) => (row.snapshot ? dateCell(row.snapshot.info.mergedAt) : waiting(row)) },
  {
    key: 'state',
    header: 'State',
    label: 'state',
    cell: (row) => {
      const key = mrStateKey(row)
      // A change that was merged or closed while the review is open keeps its old snapshot, so the state decides.
      const live = key === 'draft' || key === 'opened'
      const autoMerge = live ? row.snapshot?.info.autoMerge : undefined
      return (
        <td className="statecell" data-testid={`state-${row.id}`}>
          <StateMark kind={key} className={`statepill stateicon ${key}`} text={STATE_TEXT[key]} word={STATE_TEXT[key]} />
          {autoMerge?.enabled && (
            <StateMark
              kind="automerge"
              className="statemark automerge"
              text={`Auto-merge is on, set by ${autoMerge.by ?? 'unknown'}. ${isGithub(row) ? 'GitHub merges this change request when its requirements are met.' : 'GitLab merges this change request when the pipeline succeeds.'}`}
            />
          )}
          {live && row.snapshot?.info.conflicts && (
            <StateMark kind="conflicts" className="statemark conflicts" text="Has merge conflicts with the target branch" />
          )}
        </td>
      )
    }
  }
]

function groupName(label: string | null, state: MrStateKey | null): string {
  if (state) return STATE_TEXT[state]
  if (label === 'approved') return 'Approved'
  if (label === 'notApproved') return 'Not approved'
  return label ?? ''
}

export interface ChangesTableProps {
  rows: ChangeRow[]
  sort: TableSort | null
  /** A click on a header. The caller owns the cycle of the sort. */
  onSort: (key: MrSortKey) => void
  filters: MrFilters
  onFilters: (next: MrFilters) => void
  /** The group levels, outermost first: none, one or two modes. */
  groupModes: RowGroupMode[]
  onGroupModes: (modes: RowGroupMode[]) => void
  /** The review that holds a change. A table that has it offers the group mode In review, and a table that has not does not. */
  reviewOf?: (row: ChangeRow) => ReviewRef | null
  /** The collapsed group keys, when the caller keeps them (for example one set for each tab). Without it, the table keeps them itself. */
  collapsed?: Set<string>
  onCollapsed?: (next: Set<string>) => void
  /** An extra first column, for example a checkbox. */
  leading?: { header: React.ReactNode; cell: (row: ChangeRow) => React.ReactNode }
  /** An extra last column, for example the review that holds the change. */
  trailing?: { header: React.ReactNode; cell: (row: ChangeRow) => React.ReactNode }
  onAction?: (row: ChangeRow, action: RowAction) => void
  onSubmit?: (row: ChangeRow) => void
  /** The action that runs now, by row id. */
  busy: Record<string, RowAction>
  /** The last failed action, by row id. */
  errors: Record<string, RowError>
  /** Content at the left of the bar above the table. */
  head?: React.ReactNode
  headTestId?: string
  /** Content at the left of the pills in the bar above the table. */
  toolbar?: React.ReactNode
  emptyText: string
}

/** The table of changes: the pills, the group buttons, the sortable columns and the group header rows. The caller owns the data, the sort cycle and the filters. */
export function ChangesTable(props: ChangesTableProps): React.JSX.Element {
  const { rows, sort, filters } = props
  const [ownCollapsed, setOwnCollapsed] = useState<Set<string>>(new Set())
  const collapsed = props.collapsed ?? ownCollapsed
  const toggle = (key: string): void => {
    const next = new Set(collapsed)
    if (!next.delete(key)) next.add(key)
    ;(props.onCollapsed ?? setOwnCollapsed)(next)
  }

  const stacks = stackInfo(
    rows.flatMap((row) =>
      row.snapshot
        ? [
            {
              key: row.id,
              iid: row.iid,
              title: row.title,
              repo: row.repo,
              sourceBranch: row.snapshot.info.sourceBranch,
              targetBranch: row.snapshot.info.targetBranch,
              state: row.state,
              defaultBranch: row.defaultBranch
            }
          ]
        : []
    )
  )
  const sortRows = new Map<string, MrSortRow>(
    rows.map((row) => {
      const s = row.snapshot
      const review = reviewOf(row)
      const author = authorOf(row)
      return [
        row.id,
        {
          iid: row.iid,
          stackRank: stacks[row.id]?.rank ?? null,
          title: row.title,
          repo: row.repo,
          authorName: (author && row.people[author]?.name) || author || '',
          approverCount: approvedByOf(row)?.length ?? 0,
          reviewerCount: reviewersOf(row)?.length ?? null,
          pipelineStatus: s?.info.pipeline?.status ?? null,
          reviewOrder: review?.order ?? -1,
          commentsSort: s ? commentsCell(s.threads, row.drafts).sort : null,
          createdAt: s?.info.createdAt ?? '',
          updatedAt: row.updatedAt,
          mergedAt: s?.info.mergedAt ?? null,
          state: row.state,
          draft: row.draft
        }
      ]
    })
  )
  const position = new Map(rows.map((row, i) => [row.id, i]))
  const compare = (a: ChangeRow, b: ChangeRow): number =>
    sort
      ? compareValues(mrSortValue(sortRows.get(a.id)!, sort.key), mrSortValue(sortRows.get(b.id)!, sort.key)) * (sort.dir === 'asc' ? 1 : -1)
      : position.get(a.id)! - position.get(b.id)!
  const groups = groupTree(rows, props.groupModes, compare, filters, Date.now(), props.reviewOf)
  const shown = groups.reduce((n, g) => n + g.rows.length, 0)

  const counts = stateCounts(rows)
  const anyState = Object.values(filters.states).some(Boolean)
  const approvals = approvalCounts(rows, anyState ? filters.states : { draft: true, opened: true, merged: true, closed: true })
  const updatedFilter = filters.updated ?? DEFAULT_UPDATED_FILTER
  const nowMs = Date.now()
  const updatedCounts: Record<UpdatedFilterKey, number> = { today: 0, days: 0, older: 0 }
  for (const row of rows) updatedCounts[updatedFilterKey(row.updatedAt, nowMs)]++
  const ctx: CellContext = { stacks, busy: props.busy, errors: props.errors, onAction: props.onAction, onSubmit: props.onSubmit }
  const columnCount = COLUMN_DEFS.length + (props.leading ? 1 : 0) + (props.trailing ? 1 : 0)

  return (
    <>
      <div className="cardhead mrhead" data-testid={props.headTestId}>
        {props.head}
        <span className="grow" />
        <div className="mrtools">
          {props.toolbar}
          <span className="toollabel">State</span>
          <div className="seg toggles" role="group" aria-label="Show change requests by state">
            {(['draft', 'opened', 'merged', 'closed'] as MrStateKey[]).map((k) => (
              <button
                key={k}
                className={filters.states[k] ? 'on' : ''}
                aria-pressed={filters.states[k]}
                title={`Show or hide the ${STATE_TEXT[k].toLowerCase()} change requests`}
                onClick={() => props.onFilters({ ...filters, states: { ...filters.states, [k]: !filters.states[k] } })}
              >
                {STATE_TEXT[k]} <small>{counts[k]}</small>
              </button>
            ))}
          </div>
          <span className="toollabel">Approval</span>
          <div className="seg toggles" role="group" aria-label="Show change requests by approval">
            {(
              [
                ['approvedByMe', 'Approved by me', approvals.approvedByMe, 'approved by me'],
                ['approvedByOthers', 'Approved by others', approvals.approvedByOthers, 'approved by others'],
                ['notApproved', 'Not approved', approvals.notApproved, 'not approved']
              ] as const
            ).map(([k, label, count, word]) => (
              <button
                key={k}
                className={filters.approvals[k] ? 'on' : ''}
                aria-pressed={filters.approvals[k]}
                title={`Show or hide the ${word} change requests`}
                onClick={() => props.onFilters({ ...filters, approvals: { ...filters.approvals, [k]: !filters.approvals[k] } })}
              >
                {label} <small>{count}</small>
              </button>
            ))}
          </div>
          <span className="toollabel">Updated</span>
          <div className="seg toggles" role="group" aria-label="Show change requests by last update" data-testid="updated-filter">
            {UPDATED_FILTER_KEYS.map((k) => (
              <button
                key={k}
                className={updatedFilter[k] ? 'on' : ''}
                aria-pressed={updatedFilter[k]}
                title={UPDATED_FILTER_TEXT[k].title}
                onClick={() => props.onFilters({ ...filters, updated: { ...updatedFilter, [k]: !updatedFilter[k] } })}
              >
                {UPDATED_FILTER_TEXT[k].label} <small>{updatedCounts[k]}</small>
              </button>
            ))}
          </div>
          <span className="toollabel">Group by</span>
          <div className="seg" role="group" aria-label="Group the list" data-testid="group-mode">
            {GROUP_MODES.filter(([mode]) => mode !== 'review' || props.reviewOf).map(([mode, label]) => {
              const level = props.groupModes.indexOf(mode)
              const on = mode === 'none' ? props.groupModes.length === 0 : level >= 0
              return (
                <button
                  key={mode}
                  className={on ? 'on' : ''}
                  aria-pressed={on}
                  aria-label={label}
                  title={
                    mode === 'none'
                      ? 'Show one list, with no groups'
                      : on
                        ? 'Click to take this group away'
                        : props.groupModes.length === 0
                          ? 'Group the rows'
                          : 'Group the rows inside each group, as a second level'
                  }
                  onClick={() => props.onGroupModes(toggleMode(props.groupModes, mode))}
                >
                  {label}
                  {on && mode !== 'none' && props.groupModes.length > 1 && <small className="level">{level + 1}</small>}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <table className={props.leading ? 'reviews changes adaptive' : 'reviews changes'}>
        <thead>
          <tr>
            {props.leading && <th>{props.leading.header}</th>}
            {COLUMN_DEFS.map((c) => (
              <th key={c.key} className={`col-${c.key}`} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <button className="link" data-testid={`sort-${c.key}`} title={`Sort by ${c.label}`} onClick={() => props.onSort(c.key)}>
                  {c.header}
                  {sort?.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </button>
              </th>
            ))}
            {props.trailing && <th className="col-inreview">{props.trailing.header}</th>}
          </tr>
        </thead>
        <tbody>
          {shown === 0 && (
            <tr>
              <td colSpan={columnCount} className="muted">
                {props.emptyText}
              </td>
            </tr>
          )}
          {groups.map((g) => {
            const open = g.key === null || !collapsed.has(g.key)
            /** Each cell carries the class of its column, so the style sheet can give the column its smallest and largest width. */
            const inColumn = (key: MrSortKey, cell: React.JSX.Element): React.JSX.Element => {
              const el = cell as React.ReactElement<{ className?: string }>
              return cloneElement(el, { className: [el.props.className, `col-${key}`].filter(Boolean).join(' ') })
            }
            const rowsOf = (list: ChangeRow[]): React.ReactNode[] =>
              list.map((row) => (
                <tr key={row.id} data-testid={`mr-${row.id}`} data-url={row.url}>
                  {props.leading && <td>{props.leading.cell(row)}</td>}
                  {COLUMN_DEFS.map((c) => (
                    <Fragment key={c.key}>{inColumn(c.key, c.cell(row, ctx))}</Fragment>
                  ))}
                  {props.trailing && <td className="col-inreview">{props.trailing.cell(row)}</td>}
                </tr>
              ))
            const header = (group: RowGroup, sub: boolean): React.ReactNode => {
              const name = groupName(group.label, group.state)
              const isOpen = !collapsed.has(group.key as string)
              return (
                <tr key={group.key} className={sub ? 'minegroup subgroup' : 'minegroup'} data-testid={sub ? 'subgroup-row' : 'group-row'}>
                  <td colSpan={columnCount}>
                    <button
                      className="chevbtn"
                      data-testid="group-toggle"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? 'Collapse' : 'Expand'} the ${name} group`}
                      onClick={() => toggle(group.key as string)}
                    >
                      {isOpen ? '▴' : '▾'}
                    </button>
                    <button className="link" onClick={() => toggle(group.key as string)}>
                      {`${name} · ${group.rows.length}`}
                    </button>
                  </td>
                </tr>
              )
            }
            return [
              g.key !== null && g.rows.length > 0 && header(g, false),
              ...(open
                ? g.children
                  ? g.children.flatMap((c) => [c.rows.length > 0 && header(c, true), ...(collapsed.has(c.key as string) ? [] : rowsOf(c.rows))])
                  : rowsOf(g.rows)
                : [])
            ]
          })}
        </tbody>
      </table>
    </>
  )
}
