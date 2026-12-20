import { newCommentId } from '@shared/comments'
import { composeChanges, findReview, readLocalChanges, readStrings, suggestId } from '@shared/control-reviews'
import { idTakenMessage, ID_MAX, reviewWithId, slugFromName } from '@shared/review'
import { buildDraft, selectFiles, findFile, formatDiff, formatFile, listFiles, listThreads, LEVEL_OF, type LevelArg } from '@shared/control-review'
import {
  commitEdit,
  commitsEdit,
  commitsInRange,
  fileEdit,
  filesEdit,
  listCommits,
  parseFileId,
  resolveSha,
  type CommitMeta,
  type CommitWhen
} from '@shared/control-viewed'
import { changeFilterPatch, fileFilterPatch, ROLE_OF, type ChangeList } from '@shared/control-filters'
import { fileKind } from '@shared/file-kinds'
import { applyPref, HOME, readPref, reviewScope } from './prefs'
import { api } from './api'
import { nav } from './nav'
import type { ReviewCtx } from './features/review-context'

// The control interface of the window. An outside tool (an MCP client) asks, the main process relays the request here, and this file answers
// from the state that the window holds now. The open review publishes itself, and the tools read it through `active`.

let active: (() => ReviewCtx) | null = null
/** The most paths that a bulk viewed call lists back, and the most comments that one call may add. */
const MAX_LISTED_PATHS = 200
const MAX_COMMENTS = 100

/** The open review calls this when it mounts, with a function that gives its newest state, and calls it with null when it goes away. */
export function setActiveReview(get: (() => ReviewCtx) | null): void {
  active = get
}

let openHandler: ((slug: string) => Promise<string | null>) | null = null

/** The app calls this with a function that opens a review on the screen. It gives back an error text, or null when it worked. */
export function setOpenReviewHandler(fn: ((slug: string) => Promise<string | null>) | null): void {
  openHandler = fn
}

async function showReview(slug: string): Promise<void> {
  if (!openHandler) throw new Error('The window cannot open a review now.')
  const failed = await openHandler(slug)
  if (failed) throw new Error(failed)
}

const TAB_NAMES: Record<string, string> = { mrs: 'Code changes', summarised: 'Summarised', diff: 'Diff', issues: 'Issues', ac: 'Acceptance criteria' }

function review(): ReviewCtx {
  if (!active) throw new Error('No review is open in the window. Open a review first.')
  return active()
}

/** Refuses a missing or wrongly typed argument, and an argument that the tool does not have, with a text the caller can read. */
function readArgs(
  args: Record<string, unknown>,
  shape: Record<string, 'string' | 'boolean' | 'number' | 'array'>,
  required: string[] = []
): Record<string, string | boolean | number | unknown[] | undefined> {
  for (const key of Object.keys(args)) if (!(key in shape)) throw new Error(`Unknown argument: ${key}.`)
  const out: Record<string, string | boolean | number | unknown[] | undefined> = {}
  for (const [key, type] of Object.entries(shape)) {
    const v = args[key]
    if (v === undefined) {
      if (required.includes(key)) throw new Error(`Missing argument: ${key}.`)
      continue
    }
    if (type === 'array' ? !Array.isArray(v) : typeof v !== type) throw new Error(`The argument ${key} must be ${type === 'array' ? 'a list' : `a ${type}`}.`)
    out[key] = v as string | boolean | number | unknown[]
  }
  return out
}

function stateOf(): unknown {
  const place = nav.current
  if (place.screen !== 'review' || !active) return { screen: place.screen, homeTab: place.homeTab, review: null }
  const r = active()
  const open = parseFileId(place.file)
  const viewedFiles = r.control.files.filter((f) => r.viewed.has(f.id)).length
  return {
    screen: 'review',
    review: {
      slug: r.slug,
      id: r.data.id,
      title: r.data.title,
      tab: place.reviewTab ?? 'mrs',
      tabName: TAB_NAMES[place.reviewTab ?? 'mrs'] ?? place.reviewTab,
      openFile: open ? { mr: open.mr, path: open.path } : null,
      changes: r.data.mrs.map((m) => ({
        key: m.key,
        title: m.snapshot.info.title,
        state: m.snapshot.info.state,
        draft: m.snapshot.info.draft,
        repo: m.repo,
        files: m.files.length,
        hasDiff: !m.noDiff
      })),
      viewed: { files: viewedFiles, total: r.control.files.length },
      draftComments: Object.keys(r.drafts).length,
      acceptedSections: Object.keys(r.accepted).length,
      commitsLoaded: Object.keys(r.control.order).length > 0
    }
  }
}

/** The date, author and subject of every commit of the review, from git. A change with no local clone gives none. */
async function commitMeta(r: ReviewCtx, only?: string): Promise<{ meta: CommitMeta; dated: Record<string, CommitWhen[]> }> {
  const meta: CommitMeta = {}
  const dated: Record<string, CommitWhen[]> = {}
  await Promise.all(
    Object.keys(r.control.order)
      .filter((mr) => only === undefined || mr === only)
      .map(async (mr) => {
        const res = await api.commits.ofChange({ slug: r.slug, mr })
        if (!res.ok) return
        dated[mr] = res.value.map((c) => ({ sha: c.sha, date: c.date, uncommitted: c.uncommitted }))
        for (const c of res.value) if (!c.uncommitted) meta[c.sha] = { date: c.date, author: c.author, subject: c.subject }
      })
  )
  return { meta, dated }
}

function commitsReady(r: ReviewCtx): void {
  if (Object.keys(r.control.order).length === 0) throw new Error('The commits of the review are still loading. Try again in a moment.')
}

/** Runs one tool. It throws with a readable text when the request cannot be done. */
export async function runTool(tool: string, args: Record<string, unknown>): Promise<unknown> {
  switch (tool) {
    case 'get_state':
      readArgs(args, {})
      return stateOf()
    case 'list_commits': {
      const a = readArgs(args, { mr: 'string' })
      const r = review()
      commitsReady(r)
      const { meta } = await commitMeta(r, a['mr'] as string | undefined)
      return listCommits(r.control.files, r.control.order, r.control.marks, a['mr'] as string | undefined, meta)
    }
    case 'set_commit_viewed': {
      const a = readArgs(args, { sha: 'string', viewed: 'boolean', mr: 'string' }, ['sha'])
      const r = review()
      commitsReady(r)
      const found = resolveSha(a['sha'] as string, r.control.order)
      if ('error' in found) throw new Error(found.error)
      const on = a['viewed'] !== false
      const edit = commitEdit(r.control.files, found.sha, on, a['mr'] as string | undefined)
      if ('error' in edit) throw new Error(edit.error)
      r.control.edit(edit.add, edit.remove)
      return { sha: found.sha, viewed: on, files: edit.files }
    }
    case 'set_commits_viewed': {
      const a = readArgs(args, { before: 'string', after: 'string', viewed: 'boolean', mr: 'string' })
      const r = review()
      commitsReady(r)
      const mr = a['mr'] as string | undefined
      if (mr !== undefined && !(mr in r.control.order))
        throw new Error(`No change ${mr} in the open review. The changes are: ${Object.keys(r.control.order).join(', ')}.`)
      const { dated } = await commitMeta(r, mr)
      if (Object.keys(dated).length === 0) throw new Error('The dates of the commits could not be read. A change with no local clone has no commit dates.')
      const shas = new Set<string>()
      for (const list of Object.values(dated)) {
        const got = commitsInRange(list, { before: a['before'] as string | undefined, after: a['after'] as string | undefined })
        if ('error' in got) throw new Error(got.error)
        for (const sha of got) shas.add(sha)
      }
      const on = a['viewed'] !== false
      const edit = commitsEdit(r.control.files, [...shas], on, mr)
      r.control.edit(edit.add, edit.remove)
      return { viewed: on, commits: shas.size, files: edit.files, before: a['before'] ?? null, after: a['after'] ?? null }
    }
    case 'set_file_viewed': {
      const a = readArgs(args, { path: 'string', viewed: 'boolean', mr: 'string' })
      const r = review()
      commitsReady(r)
      const open = parseFileId(nav.current.file)
      const path = (a['path'] as string | undefined) ?? open?.path
      if (!path) throw new Error('No file is open and no path was given.')
      // The open file knows its change, so a path that two changes share is not ambiguous.
      const mr = (a['mr'] as string | undefined) ?? (a['path'] === undefined ? open?.mr : undefined)
      const on = a['viewed'] !== false
      const edit = fileEdit(r.control.files, path, on, mr)
      if ('error' in edit) throw new Error(edit.error)
      r.control.edit(edit.add, edit.remove)
      return { path, viewed: on }
    }
    case 'set_files_viewed': {
      const a = readArgs(args, { paths: 'array', status: 'array', kinds: 'array', path_contains: 'string', mr: 'string', all: 'boolean', viewed: 'boolean' })
      const paths = readStrings(a['paths'], 'paths')
      const status = readStrings(a['status'], 'status')
      const kinds = readStrings(a['kinds'], 'kinds')
      for (const x of [paths, status, kinds]) if ('error' in x) throw new Error(x.error)
      const r = review()
      commitsReady(r)
      const picks = selectFiles(
        r.data.mrs,
        {
          mr: a['mr'] as string | undefined,
          paths: a['paths'] === undefined ? undefined : (paths as string[]),
          status: a['status'] === undefined ? undefined : (status as string[]),
          kinds: a['kinds'] === undefined ? undefined : (kinds as string[]),
          pathContains: a['path_contains'] as string | undefined,
          all: a['all'] === true
        },
        fileKind
      )
      if ('error' in picks) throw new Error(picks.error)
      const on = a['viewed'] !== false
      const edit = filesEdit(r.control.files, picks, on)
      r.control.edit(edit.add, edit.remove)
      return { viewed: on, files: edit.files, paths: picks.map((p) => p.path).slice(0, MAX_LISTED_PATHS), more: Math.max(0, picks.length - MAX_LISTED_PATHS) }
    }
    case 'add_draft_comments': {
      const a = readArgs(args, { comments: 'array' }, ['comments'])
      const list = a['comments'] as unknown[]
      if (list.length === 0) throw new Error('comments is empty.')
      if (list.length > MAX_COMMENTS) throw new Error(`At most ${MAX_COMMENTS} comments in one call.`)
      const r = review()
      const open = parseFileId(nav.current.file)
      // Every comment is built first, so one bad comment saves none.
      const built = list.map((raw, i) => {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`comments[${i}] must be an object.`)
        const c = readArgs(raw as Record<string, unknown>, { body: 'string', path: 'string', line: 'number', side: 'string', mr: 'string' }, ['body'])
        if (c['side'] !== undefined && c['side'] !== 'new' && c['side'] !== 'old') throw new Error(`comments[${i}]: the side must be new or old.`)
        const b = buildDraft(
          r.data.mrs,
          {
            body: c['body'] as string,
            path: c['path'] as string | undefined,
            line: c['line'] as number | undefined,
            side: c['side'] as 'new' | 'old' | undefined,
            mr: c['mr'] as string | undefined
          },
          newCommentId(),
          open && open.path === c['path'] ? open.mr : undefined
        )
        if ('error' in b) throw new Error(`comments[${i}]: ${b.error}`)
        return b.draft
      })
      const saved: { id: string; mr: string; path: string | null; line: number | null }[] = []
      for (const d of built) {
        const failed = await r.saveDraft(d)
        if (failed) throw new Error(`Saved ${saved.length} of ${built.length}, then a draft failed: ${failed}`)
        saved.push({ id: d.id, mr: d.mr, path: d.path, line: d.newLine ?? d.oldLine })
      }
      return { saved: saved.length, posted: false, drafts: saved, note: 'Drafts. None is posted. The reviewer posts or deletes them in the app.' }
    }
    case 'delete_drafts': {
      const a = readArgs(args, { ids: 'array', all: 'boolean' })
      const ids = readStrings(a['ids'], 'ids')
      if ('error' in ids) throw new Error(ids.error)
      const r = review()
      if (a['ids'] === undefined && a['all'] !== true) throw new Error('Give ids, or all:true for every draft.')
      const wanted = a['all'] === true ? Object.keys(r.drafts) : ids
      const missing = wanted.filter((id) => !r.drafts[id])
      if (missing.length > 0) throw new Error(`No draft ${missing.slice(0, 5).join(', ')}. Nothing was deleted.`)
      for (const id of wanted) await r.removeDraft(id)
      return { deleted: wanted.length }
    }
    case 'set_file_filters': {
      const a = readArgs(args, {
        text: 'string',
        statuses: 'array',
        kinds: 'array',
        comments: 'array',
        unviewed_only: 'boolean',
        commented_only: 'boolean',
        clear: 'boolean'
      })
      const patch = fileFilterPatch(a)
      if ('error' in patch) throw new Error(patch.error)
      const scope = reviewScope(review().slug)
      for (const [name, value] of Object.entries(patch)) applyPref(scope, `diff.${name}`, value)
      return { applied: patch }
    }
    case 'set_change_filters': {
      const a = readArgs(args, { list: 'string', states: 'array', approvals: 'array', updated: 'array', show: 'boolean' }, ['list'])
      if (a['list'] !== 'owned' && a['list'] !== 'reviewer') throw new Error('list must be owned or reviewer.')
      for (const k of ['states', 'approvals', 'updated']) {
        const v = readStrings(a[k], k)
        if ('error' in v) throw new Error(v.error)
      }
      const patch = changeFilterPatch(a)
      if ('error' in patch) throw new Error(patch.error)
      const role = ROLE_OF[a['list'] as ChangeList]
      const key = `list:${role}`
      const saved = readPref(HOME, key, (v) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}))
      const old = typeof saved['filters'] === 'object' && saved['filters'] !== null ? (saved['filters'] as Record<string, unknown>) : {}
      applyPref(HOME, key, { ...saved, filters: { ...old, ...patch } })
      if (a['show'] !== false) applyPref(HOME, 'tab', role)
      const onHome = nav.current.screen === 'home'
      return {
        list: a['list'],
        applied: patch,
        shown: a['show'] !== false && onHome,
        ...(onHome ? {} : { note: 'The filters are saved. The window is on a review, so it was not moved. It shows them on Home.' })
      }
    }
    case 'list_reviews': {
      readArgs(args, {})
      const list = await api.reviews.list()
      const openSlug = nav.current.screen === 'review' && active ? active().slug : null
      return list.map((r) => ({
        slug: r.slug,
        id: r.id,
        title: r.title,
        changes: r.mrKeys,
        issues: r.issueCount,
        lastOpened: r.openedAt,
        open: r.slug === openSlug,
        ...(r.unreadable ? { unreadable: true } : {})
      }))
    }
    case 'open_review': {
      const a = readArgs(args, { review: 'string' }, ['review'])
      const list = await api.reviews.list()
      const found = findReview(list, a['review'] as string)
      if ('error' in found) throw new Error(found.error)
      if (list.find((r) => r.slug === found.slug)?.unreadable) throw new Error(`The review ${found.id} cannot be read, so it cannot be opened.`)
      await showReview(found.slug)
      return { opened: found.slug, id: found.id }
    }
    case 'add_to_review': {
      const a = readArgs(args, { review: 'string', change_urls: 'array', local_changes: 'array', issues: 'array', open: 'boolean' })
      const urls = readStrings(a['change_urls'], 'change_urls')
      const locals = readLocalChanges(a['local_changes'])
      const issues = readStrings(a['issues'], 'issues')
      for (const x of [urls, locals, issues]) if ('error' in x) throw new Error(x.error)
      const changes = composeChanges(urls as string[], locals as Exclude<typeof locals, { error: string }>)
      if ('error' in changes) throw new Error(changes.error)
      const list = await api.reviews.list()
      const open = nav.current.screen === 'review' && active ? active().slug : null
      const named = a['review'] as string | undefined
      if (named === undefined && open === null) throw new Error('No review is open, so say which review to add to with review.')
      const found = named === undefined ? list.find((r) => r.slug === open) : findReview(list, named)
      if (!found) throw new Error('The open review was not found.')
      if ('error' in found) throw new Error(found.error)
      const added = await api.reviews.addTo({ slug: found.slug, urls: changes.text, issues: (issues as string[]).join('\n') })
      if (!added.ok) throw new Error(added.error)
      // An open review holds the old list of changes until it is built again.
      const openReview = open === found.slug && active !== null ? active() : null
      const isOpen = openReview !== null
      // The list of changes changed, so the screen starts again.
      openReview?.reload(true)
      if (a['open'] === true && !isOpen) await showReview(found.slug)
      return {
        review: found.slug,
        id: found.id,
        addedChanges: added.value.addedChanges,
        addedIssues: added.value.addedIssues,
        rebuilt: isOpen,
        opened: a['open'] === true
      }
    }
    case 'create_review': {
      const a = readArgs(args, { id: 'string', title: 'string', change_urls: 'array', local_changes: 'array', issues: 'array', open: 'boolean' })
      const urls = readStrings(a['change_urls'], 'change_urls')
      const locals = readLocalChanges(a['local_changes'])
      const issues = readStrings(a['issues'], 'issues')
      for (const x of [urls, locals, issues]) if ('error' in x) throw new Error(x.error)
      const changes = composeChanges(urls as string[], locals as Exclude<typeof locals, { error: string }>)
      if ('error' in changes) throw new Error(changes.error)
      if (changes.count === 0) throw new Error('A review needs at least one change. Give change_urls or local_changes.')
      const id = ((a['id'] as string | undefined)?.trim() || suggestId(issues as string[], urls as string[]) || '').slice(0, ID_MAX)
      if (id === '') throw new Error('Give an id for the review.')
      const list = await api.reviews.list()
      if (reviewWithId(id, list) !== null) throw new Error(idTakenMessage(id))
      const slug = slugFromName(
        id,
        list.map((r) => r.slug)
      )
      const input = { urls: changes.text, issues: (issues as string[]).join('\n'), slug }
      const checked = await api.reviews.check(input)
      if (!checked.ok) throw new Error(checked.error)
      const skipped = checked.value.mrs.filter((m) => m.skipped).map((m) => ({ change: m.key, reason: m.skipped }))
      if (skipped.length === checked.value.mrs.length) throw new Error(`Nothing can be reviewed: ${skipped.map((s) => `${s.change} (${s.reason})`).join('; ')}`)
      const created = await api.reviews.create({ ...input, id, title: (a['title'] as string | undefined)?.trim() ?? '', overwrite: false })
      if (!created.ok) throw new Error(created.error)
      if (a['open'] === true) await showReview(created.value.slug)
      return { slug: created.value.slug, id, changes: checked.value.mrs.length - skipped.length, skipped, opened: a['open'] === true }
    }
    case 'list_files': {
      const a = readArgs(args, { unviewed_only: 'boolean', mr: 'string' })
      const r = review()
      return listFiles(r.data.mrs, r.viewed, r.drafts, { mr: a['mr'] as string | undefined, unviewedOnly: a['unviewed_only'] === true })
    }
    case 'get_diff': {
      const a = readArgs(args, { path: 'string', mr: 'string', level: 'string' }, ['path'])
      const level = (a['level'] as string | undefined) ?? 'code'
      if (!(level in LEVEL_OF)) throw new Error('The level must be code, mechanical or all.')
      const found = findFile(review().data.mrs, a['path'] as string, a['mr'] as string | undefined)
      if ('error' in found) throw new Error(found.error)
      return { mr: found.mr.key, ...formatDiff(found.file, level as LevelArg) }
    }
    case 'get_file': {
      const a = readArgs(args, { path: 'string', mr: 'string', from: 'number', to: 'number' }, ['path'])
      const found = findFile(review().data.mrs, a['path'] as string, a['mr'] as string | undefined)
      if ('error' in found) throw new Error(found.error)
      const part = formatFile(found.file, a['from'] as number | undefined, a['to'] as number | undefined)
      if ('error' in part) throw new Error(part.error)
      return { mr: found.mr.key, path: found.file.path, ...part }
    }
    case 'list_threads': {
      const a = readArgs(args, { path: 'string', mr: 'string', state: 'string' })
      const state = (a['state'] as string | undefined) ?? 'open'
      if (state !== 'open' && state !== 'resolved' && state !== 'all') throw new Error('The state must be open, resolved or all.')
      const r = review()
      return listThreads(r.data.mrs, r.drafts, { path: a['path'] as string | undefined, mr: a['mr'] as string | undefined, state })
    }
    case 'add_draft_comment': {
      const a = readArgs(args, { body: 'string', path: 'string', line: 'number', side: 'string', mr: 'string' }, ['body'])
      if (a['side'] !== undefined && a['side'] !== 'new' && a['side'] !== 'old') throw new Error('The side must be new or old.')
      const r = review()
      // The open file tells which change a path belongs to when two changes share it.
      const open = parseFileId(nav.current.file)
      const built = buildDraft(
        r.data.mrs,
        {
          body: a['body'] as string,
          path: a['path'] as string | undefined,
          line: a['line'] as number | undefined,
          side: a['side'] as 'new' | 'old' | undefined,
          mr: a['mr'] as string | undefined
        },
        newCommentId(),
        open && open.path === a['path'] ? open.mr : undefined
      )
      if ('error' in built) throw new Error(built.error)
      const failed = await r.saveDraft(built.draft)
      if (failed) throw new Error(`The draft was not saved: ${failed}`)
      const d = built.draft
      return {
        id: d.id,
        mr: d.mr,
        path: d.path,
        line: d.newLine ?? d.oldLine,
        posted: false,
        note: 'A draft. It is not posted. The reviewer posts it or deletes it in the app.'
      }
    }
    case 'delete_draft': {
      const a = readArgs(args, { id: 'string' }, ['id'])
      const r = review()
      const id = a['id'] as string
      if (!r.drafts[id]) throw new Error(`No draft ${id}. A comment that is already posted cannot be deleted here.`)
      await r.removeDraft(id)
      return { id, deleted: true }
    }
    case 'open_file': {
      const a = readArgs(args, { path: 'string', line: 'number', mr: 'string' }, ['path'])
      const r = review()
      const found = findFile(r.data.mrs, a['path'] as string, a['mr'] as string | undefined)
      if ('error' in found) throw new Error(found.error)
      if (found.mr.noDiff) throw new Error(`${found.mr.key} has no diff, so there is no file to show.`)
      r.requestOpen(found.mr.key, found.file.path, (a['line'] as number | undefined) ?? null)
      return { opened: found.file.path, mr: found.mr.key, line: (a['line'] as number | undefined) ?? null }
    }
    default:
      throw new Error(`Unknown tool: ${tool}`)
  }
}

/** Starts to answer the requests of the main process. Returns the function that stops it. */
export function startControlBridge(): () => void {
  return api.control.onRequest((req) => {
    runTool(req.tool, req.args).then(
      (result) => void api.control.reply(req.id, { ok: true, result }),
      (e: unknown) => void api.control.reply(req.id, { ok: false, error: e instanceof Error ? e.message : String(e) })
    )
  })
}
