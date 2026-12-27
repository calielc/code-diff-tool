// The rules of the tools that change the filters. They are pure, so the unit tests cover them with no window.
import { FILE_KINDS } from './file-kinds'

export type FilterArg<T extends string> = T[] | undefined

const STATUS_OF: Record<string, 'A' | 'M' | 'D'> = { new: 'A', modified: 'M', deleted: 'D' }
const COMMENT_CHOICES = ['open', 'resolved', 'notes']

/** What a call changes in the filters of the file tree. A field that is left out stays as it is. */
export interface FileFilterPatch {
  filter?: string
  statuses?: string[]
  kinds?: string[]
  hideViewed?: boolean
  onlyComments?: boolean
  commentFilter?: string[]
}

function pick(value: unknown, name: string, allowed: string[]): string[] | undefined | { error: string } {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return { error: `${name} must be a list of words.` }
  const out: string[] = []
  for (const raw of value as string[]) {
    const word = raw.trim().toLowerCase()
    if (!allowed.includes(word)) return { error: `${name}: ${JSON.stringify(raw)} is not one of ${allowed.join(', ')}.` }
    if (!out.includes(word)) out.push(word)
  }
  return out
}

/**
 * Reads the arguments of set_file_filters. With clear:true every filter goes off first, and the other fields then apply on top.
 * An empty list turns a group of buttons off, which means that the group filters nothing.
 */
export function fileFilterPatch(a: Record<string, unknown>): FileFilterPatch | { error: string } {
  const patch: FileFilterPatch = {}
  if (a['clear'] === true) Object.assign(patch, { filter: '', statuses: [], kinds: [], hideViewed: false, onlyComments: false, commentFilter: [] })
  if (typeof a['text'] === 'string') patch.filter = a['text'].slice(0, 500)
  const statuses = pick(a['statuses'], 'statuses', Object.keys(STATUS_OF))
  const kinds = pick(
    a['kinds'],
    'kinds',
    FILE_KINDS.map((k) => k.id)
  )
  const comments = pick(a['comments'], 'comments', COMMENT_CHOICES)
  for (const x of [statuses, kinds, comments]) if (x && 'error' in x) return x
  if (statuses) patch.statuses = (statuses as string[]).map((s) => STATUS_OF[s])
  if (kinds) patch.kinds = kinds as string[]
  if (comments) patch.commentFilter = comments as string[]
  if (a['unviewed_only'] !== undefined) patch.hideViewed = a['unviewed_only'] === true
  if (a['commented_only'] !== undefined) patch.onlyComments = a['commented_only'] === true
  if (Object.keys(patch).length === 0) return { error: 'Nothing to change. Give text, statuses, kinds, comments, unviewed_only, commented_only or clear.' }
  return patch
}

export type ChangeList = 'owned' | 'reviewer'
export const ROLE_OF: Record<ChangeList, 'assigned' | 'reviewer'> = { owned: 'assigned', reviewer: 'reviewer' }

const STATE_KEY: Record<string, string> = { draft: 'draft', open: 'opened', merged: 'merged', closed: 'closed' }
const APPROVAL_KEY: Record<string, string> = { approved_by_me: 'approvedByMe', approved_by_others: 'approvedByOthers', not_approved: 'notApproved' }
const UPDATED_KEY: Record<string, string> = { today: 'today', past_few_days: 'days', older: 'older' }

export interface ChangeFilterPatch {
  states?: Record<string, boolean>
  approvals?: Record<string, boolean>
  updated?: Record<string, boolean>
}

function flags(value: unknown, name: string, keys: Record<string, string>): Record<string, boolean> | undefined | { error: string } {
  const on = pick(value, name, Object.keys(keys))
  if (on === undefined || 'error' in on) return on
  return Object.fromEntries(Object.entries(keys).map(([word, key]) => [key, on.includes(word)]))
}

/** Reads the arguments of set_change_filters. The words in a list are the pills that are on, and the others go off. A list that is left out stays as it is. */
export function changeFilterPatch(a: Record<string, unknown>): ChangeFilterPatch | { error: string } {
  const states = flags(a['states'], 'states', STATE_KEY)
  const approvals = flags(a['approvals'], 'approvals', APPROVAL_KEY)
  const updated = flags(a['updated'], 'updated', UPDATED_KEY)
  for (const x of [states, approvals, updated]) if (x && 'error' in x) return x as { error: string }
  const patch: ChangeFilterPatch = {
    ...(states ? { states: states as Record<string, boolean> } : {}),
    ...(approvals ? { approvals: approvals as Record<string, boolean> } : {}),
    ...(updated ? { updated: updated as Record<string, boolean> } : {})
  }
  if (Object.keys(patch).length === 0) return { error: 'Nothing to change. Give states, approvals or updated.' }
  return patch
}
