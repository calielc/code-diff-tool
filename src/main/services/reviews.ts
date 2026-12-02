import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, lstat, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { z } from 'zod'
import type { ChangeRef } from '@shared/provider'
import { changeKey, changeUrl, localChangeLine } from '@shared/provider'
import {
  MAX_ISSUES,
  MAX_URLS,
  NO_CLONE_REASON,
  SLUG_RE,
  parseIssueBox,
  parseUrlBox,
  slugProblem,
  type CheckResult,
  type CheckedMr,
  type ReviewChangeLink,
  type ReviewFile,
  type ReviewMr,
  type ReviewSummary,
  ID_MAX,
  idTakenMessage,
  idTooLongMessage,
  TITLE_MAX,
  titleTooLongMessage,
  reviewMrKey,
  reviewWithId,
  reviewMrOf,
  parseIssueKey
} from '@shared/review'
import type { Result } from '@shared/types'
import { readInfo } from '../clients/forge'
import { withLock } from './lock'
import { locateClone, scanClones } from './workspace'

/** All state lives in the workspace root under `.code-diff/`, which git can ignore. */
export const stateDir = (root: string): string => join(root, '.code-diff')
export const reviewsDir = (root: string): string => join(stateDir(root), 'reviews')
export const reviewDir = (root: string, slug: string): string => join(reviewsDir(root), slug)

/** Temporary file then rename (file 05 section 6.6). */
export async function atomicWrite(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, path)
}

const reviewSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  mrs: z.array(
    z.object({
      provider: z.enum(['gitlab', 'github', 'local']).default('gitlab'),
      host: z.string().default('gitlab.com'),
      projectPath: z.string(),
      iid: z.number().int().positive(),
      branch: z.string().optional(),
      base: z.string().optional(),
      uncommitted: z.boolean().optional()
    })
  ),
  skipped: z.array(z.object({ key: z.string(), url: z.string(), title: z.string(), reason: z.string() })).default([]),
  issues: z.array(z.string()).default([])
})

export async function readReviewFile(root: string, slug: string): Promise<Result<ReviewFile>> {
  if (!SLUG_RE.test(slug)) return { ok: false, error: `'${slug}' is not a slug.` }
  try {
    const raw = await readFile(join(reviewDir(root, slug), 'review.json'), 'utf8')
    const file = reviewSchema.parse(JSON.parse(raw))
    // A file from before the ID existed has no `id`, and its `title` was the name of the review. That name is the ID now, and there is no title.
    const legacy = file.id === undefined
    const id = ((legacy ? file.title : file.id) ?? '').trim() || slug
    const title = legacy ? undefined : file.title?.trim() || undefined
    return { ok: true, value: { ...file, id, title } as ReviewFile }
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT'
    return { ok: false, error: missing ? 'No such review.' : 'review.json cannot be read' }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** The folders of reviews/ that hold a readable or unreadable review.json. Files and links are not reviews. */
/** The links of the changes of a review, remote ones first, each group in the order of the file. */
function changeLinksOf(mrs: ReviewMr[]): ReviewChangeLink[] {
  const link = (m: ReviewMr): ReviewChangeLink =>
    m.provider === 'local'
      ? { label: m.branch ?? m.projectPath.slice(m.projectPath.lastIndexOf('/') + 1), url: null, localIid: m.iid, tip: m.projectPath }
      : {
          label: `${m.projectPath.split('/').slice(-2).join('/')}${m.provider === 'github' ? '#' : '!'}${m.iid}`,
          url: changeUrl({ provider: m.provider, host: m.host, project: m.projectPath, iid: m.iid }),
          localIid: null,
          tip: m.projectPath
        }
  return [...mrs.filter((m) => m.provider !== 'local'), ...mrs.filter((m) => m.provider === 'local')].map(link)
}

export async function listReviews(root: string, recent: { slug: string; openedAt: string }[], jiraSite: string | null = null): Promise<ReviewSummary[]> {
  let entries
  try {
    entries = await readdir(reviewsDir(root), { withFileTypes: true })
  } catch {
    return []
  }
  const out: ReviewSummary[] = []
  for (const e of entries) {
    if (!e.isDirectory() || !SLUG_RE.test(e.name)) continue
    const dir = reviewDir(root, e.name)
    const file = join(dir, 'review.json')
    if (!(await exists(file))) continue
    const modifiedAt = (await stat(file)).mtime.toISOString()
    const openedAt = recent.find((r) => r.slug === e.name)?.openedAt ?? null
    const parsed = await readReviewFile(root, e.name)
    if (!parsed.ok) {
      out.push({
        slug: e.name,
        id: e.name,
        title: null,
        mrCount: null,
        mrKeys: [],
        issueCount: null,
        changeLinks: [],
        issueLinks: [],
        modifiedAt,
        openedAt,
        unreadable: true
      })
      continue
    }
    out.push({
      slug: e.name,
      id: parsed.value.id,
      title: parsed.value.title ?? null,
      mrCount: parsed.value.mrs.length, // a skipped MR does not count
      mrKeys: parsed.value.mrs.map((m) => reviewMrKey({ host: m.host, project: m.projectPath, iid: m.iid })),
      issueCount: parsed.value.issues.length,
      changeLinks: changeLinksOf(parsed.value.mrs),
      issueLinks: parsed.value.issues.map((key) => {
        const jira = parseIssueKey(key) !== null
        return { key, url: jira && jiraSite ? `https://${jiraSite}/browse/${key}` : null, file: !jira }
      }),
      modifiedAt,
      openedAt,
      unreadable: false
    })
  }
  return out
}

/** The local changes of a review that exists keep their numbers. A new one takes the next free number. */
async function keepLocalNumbers(root: string, slug: string, refs: ChangeRef[]): Promise<ChangeRef[]> {
  const existing = await readReviewFile(root, slug)
  const held = existing.ok ? existing.value.mrs.filter((m) => m.provider === 'local') : []
  const idOf = (r: { project: string; branch?: string }): string => `${r.project}|${r.branch ?? ''}`
  const known = new Map(held.map((m) => [idOf({ project: m.projectPath, branch: m.branch }), m.iid]))
  let last = Math.max(0, ...held.map((m) => m.iid))
  return refs.map((r) => (r.provider === 'local' ? { ...r, iid: known.get(idOf(r)) ?? ++last } : r))
}

export interface CheckInput {
  urls: string
  issues: string
  slug: string
  /** The number of the first local change in the box. Adding to a review continues after the local changes it holds. */
  firstLocalIid?: number
  /** Editing a review that exists: a local change that it holds keeps its number, so its marks and drafts stay. */
  edit?: boolean
}

/**
 * Step 1 of creation: read each change in order, find its clone, and run the checks (file 00 section 3.3.5).
 * A failed read stops the check with `<url>: <message>`.
 */
export async function checkReview(root: string, input: CheckInput, onProgress?: (done: number, total: number) => void): Promise<Result<CheckResult>> {
  const urls = parseUrlBox(input.urls, input.firstLocalIid)
  if (input.edit) urls.refs = await keepLocalNumbers(root, input.slug, urls.refs)
  const issues = parseIssueBox(input.issues)
  if (urls.refs.length === 0 && urls.errors.length === 0) return { ok: false, error: 'Enter at least one change request URL.' }
  if (urls.errors.length > 0) return { ok: false, error: urls.errors[0].message }
  if (urls.refs.length > MAX_URLS) return { ok: false, error: `Send 1 to ${MAX_URLS} URLs.` }
  if (issues.errors.length > 0) return { ok: false, error: issues.errors[0] }
  if (issues.keys.length > MAX_ISSUES) return { ok: false, error: `Send 1 to ${MAX_ISSUES} issue keys or URLs.` }
  const problem = slugProblem(input.slug)
  if (problem) return { ok: false, error: problem }

  const clones = await scanClones(root)
  const mrs: CheckedMr[] = []
  for (const ref of urls.refs) {
    onProgress?.(mrs.length, urls.refs.length)
    let info
    try {
      info = await readInfo(ref)
    } catch (e) {
      return { ok: false, error: `${urlOf(ref)}: ${e instanceof Error ? e.message : String(e)}` }
    }
    const clone = await locateClone(root, clones, ref)
    mrs.push({
      key: `${clone?.name ?? ref.project}!${ref.iid}`,
      url: info.url,
      title: info.title,
      state: info.state,
      draft: info.draft,
      clone: clone?.name ?? null,
      skipped: clone ? null : NO_CLONE_REASON,
      ref
    })
  }
  onProgress?.(mrs.length, urls.refs.length)

  // A merged change counts as live. Closed ones get no diff.
  if (!mrs.some((m) => !m.skipped && m.state !== 'closed')) {
    return { ok: false, error: 'No change to review: every change request is closed or has no clone in the workspace.' }
  }
  return { ok: true, value: { mrs, slugExists: await exists(join(reviewDir(root, input.slug), 'review.json')) } }
}

const urlOf = (r: ChangeRef): string =>
  r.provider === 'local' ? localChangeLine(r) : `https://${r.host}/${r.project}${r.provider === 'gitlab' ? '/-/merge_requests/' : '/pull/'}${r.iid}`

export interface CreateInput extends CheckInput {
  /** The ID of the review. It is unique, and an empty one means the slug. */
  id: string
  /** The optional title. */
  title?: string
  overwrite: boolean
  /** Editing: the spec files that leave the review. */
  dropFiles?: string[]
}

/** Step 2: write review.json and nothing else (file 00 section 3.3.6). Comments, sections and Claude results of an old review stay. */
export async function createReview(root: string, input: CreateInput): Promise<Result<{ slug: string }>> {
  // Two reviews never share an ID. A review that is replaced or edited may keep its own, and a slug that is taken has its own error below.
  const id = input.id.trim() || input.slug
  // The ID is short and the title is not long. A review from before the limits may keep an ID that is longer, as long as it does not change.
  const held = input.edit ? await readReviewFile(root, input.slug) : null
  if (id.length > ID_MAX && !(held?.ok && held.value.id === id)) return { ok: false, error: idTooLongMessage }
  if ((input.title?.trim() ?? '').length > TITLE_MAX) return { ok: false, error: titleTooLongMessage }
  if (reviewWithId(id, await listReviews(root, []), input.slug) !== null) return { ok: false, error: idTakenMessage(id) }
  const checked = await checkReview(root, input)
  if (!checked.ok) return checked
  if (checked.value.slugExists && !input.overwrite) return { ok: false, error: `A review named "${input.slug}" exists.` }
  // A spec file is an issue that is not a Jira key. The box does not show it, so an edit keeps it.
  const issues = [
    ...parseIssueBox(input.issues).keys,
    ...(held?.ok ? held.value.issues.filter((k) => parseIssueKey(k) === null && !(input.dropFiles ?? []).includes(k)) : [])
  ]
  const file: ReviewFile = {
    id,
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    mrs: checked.value.mrs.filter((m) => !m.skipped).map((m) => reviewMrOf(m.ref)),
    skipped: checked.value.mrs.filter((m) => m.skipped).map((m) => ({ key: m.key, url: m.url, title: m.title, reason: m.skipped as string })),
    issues
  }
  await atomicWrite(join(reviewDir(root, input.slug), 'review.json'), JSON.stringify(file)) // one line, no indentation
  return { ok: true, value: { slug: input.slug } }
}

export interface AddToInput {
  slug: string
  urls: string
  issues: string
  /** The new title. A title that is not empty replaces the old one. */
  title?: string
}

/** Add changes and issues to an existing review. What the review holds already is kept, and nothing is added twice. */
export async function addToReview(root: string, input: AddToInput): Promise<Result<{ slug: string; addedChanges: number; addedIssues: number }>> {
  const existing = await readReviewFile(root, input.slug)
  if (!existing.ok) return existing
  const firstLocalIid = Math.max(0, ...existing.value.mrs.filter((m) => m.provider === 'local').map((m) => m.iid)) + 1
  const urls = parseUrlBox(input.urls, firstLocalIid)
  const issues = parseIssueBox(input.issues)
  if (urls.errors.length > 0) return { ok: false, error: urls.errors[0].message }
  if (issues.errors.length > 0) return { ok: false, error: issues.errors[0] }
  const title = (input.title ?? '').trim()
  if (title.length > TITLE_MAX) return { ok: false, error: titleTooLongMessage }
  if (urls.refs.length === 0 && issues.keys.length === 0 && title === '')
    return { ok: false, error: 'Nothing to add: give a change request URL, a folder path or an issue key.' }
  const file: ReviewFile = { ...existing.value, mrs: [...existing.value.mrs], skipped: [...existing.value.skipped], issues: [...existing.value.issues] }
  const same = (a: ReviewFile['mrs'][number], b: ChangeRef): boolean =>
    a.provider === 'local'
      ? b.provider === 'local' && a.projectPath === b.project && a.branch === b.branch && a.base === b.base
      : a.host === b.host && a.projectPath === b.project && a.iid === b.iid
  const fresh = urls.refs.filter((r) => !file.mrs.some((m) => same(m, r)))
  let addedChanges = 0
  if (fresh.length > 0) {
    const checked = await checkReview(root, { urls: fresh.map(urlOf).join('\n'), issues: '', slug: input.slug, firstLocalIid })
    if (!checked.ok) return checked
    for (const m of checked.value.mrs) {
      if (m.skipped) file.skipped.push({ key: m.key, url: m.url, title: m.title, reason: m.skipped })
      else {
        file.mrs.push(reviewMrOf(m.ref))
        addedChanges++
      }
    }
  }
  const newIssues = issues.keys.filter((k) => !file.issues.includes(k))
  file.issues.push(...newIssues)
  const titleChanged = title !== '' && title !== (file.title ?? '')
  if (titleChanged) file.title = title
  if (addedChanges === 0 && newIssues.length === 0 && fresh.length === 0 && !titleChanged)
    return { ok: false, error: 'Everything you gave is in the review already.' }
  await atomicWrite(join(reviewDir(root, input.slug), 'review.json'), JSON.stringify(file))
  return { ok: true, value: { slug: input.slug, addedChanges, addedIssues: newIssues.length } }
}

/** The number of pending comments of a review (Phase 5 writes comments.json). */
export async function pendingCommentCount(root: string, slug: string): Promise<number> {
  try {
    const data = JSON.parse(await readFile(join(reviewDir(root, slug), 'comments.json'), 'utf8')) as Record<string, unknown>
    return Object.keys(data).length
  } catch {
    return 0
  }
}

/**
 * The checks before a delete, in the spec's order (file 07 section 5.6 rule 4). Returns the folder to move
 * to the trash, or the message for the first failing check.
 */
export async function checkDeletable(root: string, slug: string, isBuilding: (slug: string) => boolean): Promise<Result<string>> {
  if (!SLUG_RE.test(slug)) return { ok: false, error: `'${slug}' is not a slug.` }
  const dir = reviewDir(root, slug)
  try {
    // A link is refused first, because its real path would point somewhere else and hide the cause.
    if ((await lstat(dir)).isSymbolicLink()) return { ok: false, error: `${slug} is a link, so the app will not delete it.` }
    const real = await realpath(dir)
    const parent = await realpath(reviewsDir(root))
    if (dirname(real) !== parent || !real.startsWith(parent + sep)) {
      return { ok: false, error: 'The folder is not inside the reviews folder, so the app will not delete it.' }
    }
  } catch {
    return { ok: false, error: 'No such review.' }
  }
  if (isBuilding(slug)) return { ok: false, error: 'The review is building. Cancel the build first.' }
  return { ok: true, value: dir }
}

/** Set the ID of a review. Nothing else in review.json changes, and the slug stays. A file from before the ID existed held the name in `title`, and that title goes, because the name is the ID now. */
export async function renameReview(root: string, slug: string, id: string): Promise<Result<{ id: string }>> {
  const clean = id.trim()
  if (!clean) return { ok: false, error: 'Enter an ID.' }
  if (clean.length > ID_MAX) return { ok: false, error: idTooLongMessage }
  if (!SLUG_RE.test(slug)) return { ok: false, error: `'${slug}' is not a slug.` }
  if (reviewWithId(clean, await listReviews(root, []), slug) !== null) return { ok: false, error: idTakenMessage(clean) }
  const file = join(reviewDir(root, slug), 'review.json')
  return withLock(async () => {
    let content: Record<string, unknown>
    try {
      content = JSON.parse(await readFile(file, 'utf8'))
    } catch (e) {
      return { ok: false, error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'No such review.' : 'review.json cannot be read' }
    }
    const next: Record<string, unknown> = { ...content, id: clean }
    if (content['id'] === undefined) delete next['title']
    await atomicWrite(file, JSON.stringify(next))
    return { ok: true, value: { id: clean } }
  })
}

export { changeKey, rm }
