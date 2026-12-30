// One row of the shared MR/PR table and the pure rules that group, filter, sort and count the rows.
import type { MineItem } from './my-changes'
import { UPDATE_BUCKETS, updateBucket, type UpdateBucket } from './update-bucket'
import {
  commentsCell,
  compareValues,
  mrSortValue,
  mrStateKey,
  mrVisible,
  stackInfo,
  yourReview,
  type MrFilters,
  type MrSortKey,
  type MrSortRow,
  type MrStateKey,
  type StackInfo
} from './mr-table'
import { parseChangeUrl, type ChangeSnapshot, type ChangeState, type Person } from './provider'

/** What a list row knows before the full snapshot arrives. */
export interface RowStub {
  author: string
  reviewers: string[]
  people: Record<string, Person>
  /** Null while the approvers are not known. */
  approvedBy: string[] | null
  /** True when the read of the full snapshot failed. The cells that need it show a dash and not the placeholder. */
  failed?: boolean
}

export interface ChangeRow {
  /** The url. It is unique across hosts and repos. */
  id: string
  url: string
  /** The repo path, without the host. */
  repo: string
  iid: number
  state: ChangeState
  draft: boolean
  title: string
  updatedAt: string
  snapshot: ChangeSnapshot | null
  stub: RowStub | null
  defaultBranch: string | null
  people: Record<string, Person>
  viewer: string
  drafts: number
}

export type RowGroupMode = 'none' | 'repo' | 'state' | 'approval' | 'updated' | 'review'

/** The review that holds a change, for the mode `review`: a key that stays the same (the slug) and the text of its header. */
export interface ReviewRef {
  key: string
  label: string
}

export interface RowGroup {
  /** The key for the collapsed set. Null when the list has no groups. */
  key: string | null
  /** The header text. Null when the list has no groups. */
  label: string | null
  /** The state of the group. Null in the modes repo, approval and none. */
  state: MrStateKey | null
  /** All the rows of the group, also when it has sub-groups. */
  rows: ChangeRow[]
  /** The groups of the second level, when the table groups on two levels. Their keys start with the key of this group. */
  children?: RowGroup[]
}

export { UPDATE_BUCKETS, updateBucket, type UpdateBucket }

const STATE_ORDER: MrStateKey[] = ['draft', 'opened', 'merged', 'closed']
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const textOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function rowFromMine(item: MineItem, viewer: string): ChangeRow {
  return {
    id: item.url,
    url: item.url,
    repo: item.project,
    iid: item.iid,
    state: item.state === 'draft' ? 'opened' : item.state,
    draft: item.state === 'draft',
    title: item.title,
    updatedAt: item.updatedAt,
    snapshot: null,
    stub: { author: item.author, reviewers: [...item.reviewers], people: item.people, approvedBy: item.approvedBy },
    defaultBranch: null,
    people: item.people,
    viewer,
    drafts: 0
  }
}

/** The rows of the home lists, in the order of the items. The viewer of a row is the signed-in user of its host, or empty. */
export const mineRows = (items: MineItem[], viewers: Record<string, string>): ChangeRow[] => items.map((item) => rowFromMine(item, viewers[item.host] ?? ''))

/** A row of a review: the snapshot is complete, so there is no stub. */
export function rowFromSnapshot(mr: { key: string; repo: string; defaultBranch: string | null; snapshot: ChangeSnapshot }, drafts: number): ChangeRow {
  const { info } = mr.snapshot
  return {
    id: mr.key,
    url: info.url,
    repo: mr.repo,
    iid: info.ref.iid,
    state: info.state,
    draft: info.draft,
    title: info.title,
    updatedAt: info.updatedAt,
    snapshot: mr.snapshot,
    stub: null,
    defaultBranch: mr.defaultBranch,
    people: mr.snapshot.people,
    viewer: mr.snapshot.viewer,
    drafts
  }
}

/** A row is approved when at least one person approved it. An unknown list counts as nobody. */
export function rowApproved(row: ChangeRow): boolean {
  return rowApprovers(row).length > 0
}

const rowApprovers = (row: ChangeRow): string[] => (row.snapshot ? row.snapshot.approvals.approvedBy : row.stub?.approvedBy) ?? []

/** True when the viewer is one of the approvers. A row with no known viewer is never approved by me. */
export const rowApprovedByMe = (row: ChangeRow): boolean => row.viewer !== '' && rowApprovers(row).includes(row.viewer)

/** True when someone other than the viewer approved the row. */
export const rowApprovedByOthers = (row: ChangeRow): boolean => rowApprovers(row).length - (rowApprovedByMe(row) ? 1 : 0) > 0

/** What `mrVisible` needs to know about the approvals of a row. */
export const rowApprovalFacts = (row: ChangeRow): { approverCount: number; approvedByMe: boolean } => ({
  approverCount: rowApprovers(row).length,
  approvedByMe: rowApprovedByMe(row)
})

export const rowStateKey = (row: ChangeRow): MrStateKey => mrStateKey(row)

export function stateCounts(rows: ChangeRow[]): Record<MrStateKey, number> {
  const counts: Record<MrStateKey, number> = { draft: 0, opened: 0, merged: 0, closed: 0 }
  for (const r of rows) counts[rowStateKey(r)]++
  return counts
}

/** How many rows in an enabled state are approved by me, approved by others and not approved. A row can count as both approved by me and approved by others. The approval pills do not change these counts. */
export function approvalCounts(
  rows: ChangeRow[],
  enabledStates: Record<MrStateKey, boolean>
): { approvedByMe: number; approvedByOthers: number; notApproved: number } {
  const counts = { approvedByMe: 0, approvedByOthers: 0, notApproved: 0 }
  for (const r of rows) {
    if (!enabledStates[rowStateKey(r)]) continue
    if (rowApprovedByMe(r)) counts.approvedByMe++
    if (rowApprovedByOthers(r)) counts.approvedByOthers++
    if (!rowApproved(r)) counts.notApproved++
  }
  return counts
}

/** The group levels after a click on a button. None clears them, a lit button goes out, a new button becomes the first level or the second, and a third replaces the second. */
export function toggleMode(modes: RowGroupMode[], mode: RowGroupMode): RowGroupMode[] {
  if (mode === 'none') return []
  if (modes.includes(mode)) return modes.filter((m) => m !== mode)
  return modes.length < 2 ? [...modes, mode] : [modes[0], mode]
}

/**
 * One or two levels of groups. The first mode makes the groups, and the second mode splits the rows of each group again. The key of a sub-group is the key of its group, then `>`, then its own key.
 * A mode `none` and a mode after the second are left out. With no mode left, the result is the one group of the mode `none`.
 */
export function groupTree(
  rows: ChangeRow[],
  modes: RowGroupMode[],
  compare: (a: ChangeRow, b: ChangeRow) => number,
  filters: MrFilters,
  now: number = Date.now(),
  reviewOf?: (row: ChangeRow) => ReviewRef | null
): RowGroup[] {
  const levels = modes.filter((m) => m !== 'none').slice(0, 2)
  const top = groupRows(rows, levels[0] ?? 'none', compare, filters, now, reviewOf)
  if (levels.length < 2) return top
  return top.map((g) => ({
    ...g,
    children: groupRows(g.rows, levels[1], compare, filters, now, reviewOf).map((c) => ({ ...c, key: `${g.key}>${c.key}` }))
  }))
}

/**
 * Mode `state`: one group for each state that has rows, in the order draft, opened, merged, closed.
 * Mode `repo`: one group for each host and repo path, ordered by the path and then the host, always ascending.
 * Mode `approval`: the group `approved` and then `notApproved`, without the empty ones.
 * Mode `updated`: one group for each age group that has rows, from today to months ago. The age counts from `now`.
 * Mode `review`: one group for each review that holds a change, ordered by the label, and then the group `In no review`. A change that more than one review holds goes in the group of the review that `reviewOf` names for it, so a change is in one group only.
 * Mode `none`: one group without key, label and state, even when it is empty.
 * The rows of a group follow `compare`. When it returns exactly 0, the newest update goes first and then the id ascending, in both directions.
 * The input is not changed.
 */
export function groupRows(
  rows: ChangeRow[],
  mode: RowGroupMode,
  compare: (a: ChangeRow, b: ChangeRow) => number,
  filters: MrFilters,
  now: number = Date.now(),
  reviewOf?: (row: ChangeRow) => ReviewRef | null
): RowGroup[] {
  const order = (list: ChangeRow[]): ChangeRow[] =>
    [...list].sort((a, b) => {
      const result = compare(a, b)
      return result !== 0 ? result : Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || textOrder(a.id, b.id)
    })
  const shown = rows.filter((r) => mrVisible({ state: r.state, draft: r.draft, updatedAt: r.updatedAt, ...rowApprovalFacts(r) }, filters, now))
  if (mode === 'none') return [{ key: null, label: null, state: null, rows: order(shown) }]
  if (mode === 'state')
    return STATE_ORDER.map((state) => ({
      key: `state:${state}`,
      label: state as string | null,
      state: state as MrStateKey | null,
      rows: order(shown.filter((r) => rowStateKey(r) === state))
    })).filter((g) => g.rows.length > 0)
  if (mode === 'updated')
    return UPDATE_BUCKETS.map(([bucket, label]) => ({
      key: `updated:${bucket}`,
      label: label as string | null,
      state: null as MrStateKey | null,
      rows: order(shown.filter((r) => updateBucket(r.updatedAt, now) === bucket))
    })).filter((g) => g.rows.length > 0)
  if (mode === 'review') {
    const byReview = new Map<string, { label: string; list: ChangeRow[] }>()
    const alone: ChangeRow[] = []
    for (const r of shown) {
      const ref = reviewOf?.(r) ?? null
      if (!ref) {
        alone.push(r)
        continue
      }
      const key = `review:in:${ref.key}`
      const group = byReview.get(key) ?? { label: ref.label, list: [] }
      group.list.push(r)
      byReview.set(key, group)
    }
    const groups = [...byReview.entries()]
      .map(([key, { label, list }]) => ({ key: key as string | null, label: label as string | null, state: null as MrStateKey | null, rows: order(list) }))
      .sort((a, b) => collator.compare(a.label ?? '', b.label ?? ''))
    if (alone.length > 0) groups.push({ key: 'review:none', label: 'In no review', state: null, rows: order(alone) })
    return groups
  }
  if (mode === 'approval')
    return (['approved', 'notApproved'] as const)
      .map((side) => ({
        key: `approval:${side}`,
        label: side as string | null,
        state: null as MrStateKey | null,
        rows: order(shown.filter((r) => rowApproved(r) === (side === 'approved')))
      }))
      .filter((g) => g.rows.length > 0)
  const byRepo = new Map<string, { host: string; list: ChangeRow[] }>()
  for (const r of shown) {
    const host = parseChangeUrl(r.url)?.host ?? ''
    const key = `repo:${host}/${r.repo}`
    const group = byRepo.get(key) ?? { host, list: [] }
    group.list.push(r)
    byRepo.set(key, group)
  }
  return [...byRepo.entries()]
    .map(([key, { host, list }]) => ({ key, label: list[0].repo, host, rows: order(list) }))
    .sort((a, b) => collator.compare(a.label, b.label) || textOrder(a.host, b.host))
    .map(({ host: _host, ...g }) => ({ ...g, state: null }))
}

export const authorOf = (row: ChangeRow): string | null => row.snapshot?.info.author ?? row.stub?.author ?? null
export const approvedByOf = (row: ChangeRow): string[] | null => (row.snapshot ? row.snapshot.approvals.approvedBy : (row.stub?.approvedBy ?? null))

/** A GitHub list gives no reviewers until the snapshot answers, so a stub waits with its approvers. */
export const reviewersOf = (row: ChangeRow): string[] | null =>
  row.snapshot
    ? row.snapshot.info.reviewers
    : row.stub && !(parseChangeUrl(row.url)?.provider === 'github' && row.stub.approvedBy === null)
      ? row.stub.reviewers
      : null

/** What the Your review column shows. Null while the row has no snapshot. */
export function reviewOf(row: ChangeRow): ReturnType<typeof yourReview> | null {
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

/** The stack of every row that has a snapshot, keyed by row id. */
export function rowStacks(rows: ChangeRow[]): Record<string, StackInfo> {
  return stackInfo(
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
}

/** The order of the rows for a sort of the table. With no sort, it is the order of `rows`. */
export function rowComparator(rows: ChangeRow[], sort: { key: MrSortKey; dir: 'asc' | 'desc' } | null): (a: ChangeRow, b: ChangeRow) => number {
  if (!sort) {
    const position = new Map(rows.map((row, i) => [row.id, i]))
    return (a, b) => position.get(a.id)! - position.get(b.id)!
  }
  const stacks = rowStacks(rows)
  const sortRows = new Map<string, MrSortRow>(
    rows.map((row) => {
      const s = row.snapshot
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
          reviewOrder: reviewOf(row)?.order ?? -1,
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
  const direction = sort.dir === 'asc' ? 1 : -1
  return (a, b) => compareValues(mrSortValue(sortRows.get(a.id)!, sort.key), mrSortValue(sortRows.get(b.id)!, sort.key)) * direction
}

/** The ids of the rows from the top of the table to the bottom. Hidden rows are left out, and a collapsed group keeps its place. */
export function tableOrder(
  rows: ChangeRow[],
  sort: { key: MrSortKey; dir: 'asc' | 'desc' } | null,
  modes: RowGroupMode[],
  filters: MrFilters,
  now: number = Date.now()
): string[] {
  const leaves = (g: RowGroup): ChangeRow[] => (g.children ? g.children.flatMap(leaves) : g.rows)
  return groupTree(rows, modes, rowComparator(rows, sort), filters, now)
    .flatMap(leaves)
    .map((row) => row.id)
}
