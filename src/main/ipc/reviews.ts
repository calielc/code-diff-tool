import { shell } from 'electron'
import { z } from 'zod'
import { CH } from '@shared/channels'
import { ID_MAX, SLUG_RE, TITLE_MAX } from '@shared/review'
import type { Result } from '@shared/types'
import { readAppState, writeAppState } from '../services/app-state'
import { reviewStatus } from '../services/review-status'
import { cancelBuild, isBuilding, startBuild } from '../services/build'
import { readComments, removeComment } from '../services/comments'
import { addSpecFiles, jiraSiteOf } from '../services/issues'
import { reviewMrs } from '../services/review-context'
import { addToReview, checkDeletable, checkReview, createReview, listReviews, pendingCommentCount, readReviewFile, renameReview } from '../services/reviews'
import { dropUiPrefs } from '../services/ui-prefs'
import { takePick } from './issues'
import { handle } from './guard'

const slug = z.string().regex(SLUG_RE)
const form = z.object({
  urls: z.string().max(50_000),
  issues: z.string().max(20_000),
  slug: z.string().max(200),
  edit: z.boolean().optional(),
  title: z.string().max(200).optional()
})

async function rootOrError(): Promise<Result<string>> {
  const root = (await readAppState()).workspaceRoot
  return root ? { ok: true, value: root } : { ok: false, error: 'No workspace root is set. Open Prerequisites.' }
}

export function registerReviewHandlers(): void {
  handle(CH.reviewsList, null, async () => {
    const state = await readAppState()
    return state.workspaceRoot ? listReviews(state.workspaceRoot, state.recentReviews, jiraSiteOf()) : []
  })

  // The window sends the slug and the number of a local change. The folder comes from review.json, never from the page.
  handle(CH.reviewsRevealLocal, z.object({ slug, iid: z.number().int().positive() }), async ({ slug: s, iid }) => {
    const state = await readAppState()
    if (!state.workspaceRoot) return { ok: false as const, error: 'No workspace folder is set.' }
    const file = await readReviewFile(state.workspaceRoot, s)
    const local = file.ok ? file.value.mrs.find((m) => m.provider === 'local' && m.iid === iid) : undefined
    if (!local) return { ok: false as const, error: 'This review has no such local change.' }
    shell.showItemInFolder(local.projectPath)
    return { ok: true as const, value: true as const }
  })

  // The status of one review, read from the forges. The window asks for each review on its own, so the rows fill in one by one.
  handle(CH.reviewsStatus, z.object({ slug, force: z.boolean().optional() }), async ({ slug: s, force }) => {
    // A test that answers the forge in a fixed order turns this off. The variable is ignored unless CODEDIFF_TEST is 1.
    if (process.env['CODEDIFF_TEST'] === '1' && process.env['CODEDIFF_NO_REVIEW_STATUS'] === '1') return null
    const state = await readAppState()
    return state.workspaceRoot ? reviewStatus(state.workspaceRoot, s, force === true) : null
  })

  handle(CH.reviewsCheck, form, async (input) => {
    const root = await rootOrError()
    return root.ok ? checkReview(root.value, input) : root
  })

  handle(
    CH.reviewsCreate,
    form.extend({
      id: z.string(),
      title: z.string().max(TITLE_MAX).optional(),
      overwrite: z.boolean(),
      pick: z.string().uuid().optional(),
      dropFiles: z.array(z.string().max(300)).max(100).optional()
    }),
    async (input): Promise<Result<{ slug: string; problems: Record<string, string> }>> => {
      const root = await rootOrError()
      if (!root.ok) return root
      // Editing a review: the changes that leave it take their unsent drafts with them.
      const before = input.edit ? await reviewMrs(root.value, input.slug) : null
      const created = await createReview(root.value, input)
      if (!created.ok) return created
      if (before?.ok) {
        const after = await reviewMrs(root.value, input.slug)
        const kept = after.ok ? new Set(after.value.keys()) : new Set<string>()
        const gone = new Set([...before.value.keys()].filter((k) => !kept.has(k)))
        for (const d of Object.values(await readComments(root.value, input.slug))) if (gone.has(d.mr)) await removeComment(root.value, input.slug, d.id)
      }
      // Spec files picked in the form join the review once it exists. A refused file is reported, and the review stays.
      const paths = takePick(input.pick)
      const added = paths.length > 0 ? await addSpecFiles(root.value, created.value.slug, paths) : null
      return { ok: true, value: { slug: created.value.slug, problems: added?.ok ? added.value.problems : added ? { files: added.error } : {} } }
    }
  )

  handle(CH.reviewsAddTo, form, async (input) => {
    const root = await rootOrError()
    return root.ok ? addToReview(root.value, input) : root
  })

  handle(CH.reviewsOpen, slug, async (s) => {
    const state = await readAppState()
    const recent = [{ slug: s, openedAt: new Date().toISOString() }, ...state.recentReviews.filter((r) => r.slug !== s)].slice(0, 50)
    await writeAppState({ recentReviews: recent, lastReview: s })
  })

  handle(CH.reviewsBuild, slug, async (s, event) => {
    const root = await rootOrError()
    if (!root.ok) return root
    return startBuild(root.value, s, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send(CH.reviewsBuildProgress, p)
    })
  })

  handle(CH.reviewsCancelBuild, slug, (s) => {
    cancelBuild(s)
  })

  handle(CH.reviewsRename, z.object({ slug, id: z.string().trim().min(1).max(ID_MAX) }), async (input): Promise<Result<{ id: string }>> => {
    const root = await rootOrError()
    return root.ok ? renameReview(root.value, input.slug, input.id) : root
  })

  handle(CH.reviewsDeleteInfo, slug, async (s): Promise<Result<{ path: string; pending: number }>> => {
    const root = await rootOrError()
    if (!root.ok) return root
    const ok = await checkDeletable(root.value, s, isBuilding)
    return ok.ok ? { ok: true, value: { path: ok.value, pending: await pendingCommentCount(root.value, s) } } : ok
  })

  // Moves the folder to the system trash, never a permanent delete (file 07 section 5.6 rule 5).
  handle(CH.reviewsDelete, slug, async (s): Promise<Result<true>> => {
    const root = await rootOrError()
    if (!root.ok) return root
    const ok = await checkDeletable(root.value, s, isBuilding)
    if (!ok.ok) return ok
    try {
      await shell.trashItem(ok.value)
    } catch (e) {
      return { ok: false, error: `Could not move the folder to the trash: ${e instanceof Error ? e.message : String(e)}. Nothing was deleted.` }
    }
    const state = await readAppState()
    await writeAppState({
      recentReviews: state.recentReviews.filter((r) => r.slug !== s),
      lastReview: state.lastReview === s ? undefined : state.lastReview
    })
    await dropUiPrefs(`review:${s}`)
    return { ok: true, value: true }
  })
}
