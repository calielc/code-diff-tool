import { z } from 'zod'
import { CH } from '@shared/channels'
import { SLUG_RE } from '@shared/review'
import { readImageDiff } from '../services/images'
import { handle } from './guard'

const sha = z.string().regex(/^[0-9a-f]{40}$/)

export function registerImageHandlers(): void {
  handle(
    CH.imagesRead,
    z.object({
      slug: z.string().regex(SLUG_RE),
      mr: z.string().max(500),
      path: z.string().max(2000),
      oldPath: z.string().max(2000),
      status: z.enum(['A', 'D', 'M', 'R']),
      sha: sha.optional(),
      from: sha.optional()
    }),
    (a) => readImageDiff(a.slug, a.mr, a.path, a.oldPath, a.status, a.sha, a.from)
  )
}
