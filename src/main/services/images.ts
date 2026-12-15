import type { Result } from '@shared/types'
import { MAX_PREVIEW_BYTES, previewMime, type ImageDiffData, type ImageSide } from '@shared/image-diff'
import { commitList, mergeBase, parentOf, readBlob } from '../clients/git'
import { sessionOf } from './session'

const SHA_RE = /^[0-9a-f]{40}$/

/** One picture at one revision, as a data URL. A picture over the limit gives its size and no URL. A missing file gives null. */
async function sideOf(dir: string, revision: string, path: string, mime: string): Promise<ImageSide | null> {
  const blob = await readBlob(dir, revision, path).catch(() => null)
  if (!blob) return null
  if ('tooLarge' in blob) return { bytes: MAX_PREVIEW_BYTES + 1, url: null }
  const bytes = blob.bytes.length
  return { bytes, url: bytes > MAX_PREVIEW_BYTES ? null : `data:${mime};base64,${blob.bytes.toString('base64')}` }
}

/**
 * The old and the new picture of a file of a change. With no `sha` they are the merge base and the head of the change.
 * With `sha` they are its first parent (or `from`) and the commit. The page never sends a revision, only a commit that the change holds.
 */
export async function readImageDiff(
  slug: string,
  mrKey: string,
  path: string,
  oldPath: string,
  status: string,
  sha?: string,
  from?: string
): Promise<Result<ImageDiffData>> {
  const mime = previewMime(path)
  if (!mime) return { ok: false, error: 'This file is not a picture that the app can show.' }
  const s = sessionOf(slug)
  const mr = s?.result.mrs.find((m) => m.key === mrKey)
  const clone = s?.cloneOf.get(mrKey)
  if (!s || !mr || !clone) return { ok: false, error: 'This change has no local clone, so its pictures cannot be read.' }
  const dir = clone.dir
  try {
    const refs = mr.snapshot.info.diffRefs
    const base = (await mergeBase(dir, refs.base, refs.head)) ?? refs.base
    let oldRev = base
    let newRev = refs.head
    if (sha) {
      if (!SHA_RE.test(sha) || (from !== undefined && !SHA_RE.test(from))) return { ok: false, error: 'Not a commit id.' }
      const all = await commitList(dir, base, refs.head)
      if (!all.some((c) => c.sha === sha) || (from !== undefined && !all.some((c) => c.sha === from))) {
        return { ok: false, error: 'That commit is not part of this change.' }
      }
      const parent = from ?? (await parentOf(dir, sha))
      if (!parent) return { ok: false, error: 'That is the first commit of the repository, so it has no parent to compare with.' }
      oldRev = parent
      newRev = sha
    }
    const [oldSide, newSide] = await Promise.all([
      status === 'A' ? null : sideOf(dir, oldRev, oldPath, mime),
      status === 'D' ? null : sideOf(dir, newRev, path, mime)
    ])
    return { ok: true, value: { old: oldSide, new: newSide } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
