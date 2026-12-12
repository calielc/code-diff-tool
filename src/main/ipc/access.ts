import { z } from 'zod'
import { CH } from '@shared/channels'
import type { Result } from '@shared/types'
import { removeAccess, saveAccess } from '../services/credentials'
import { resetViewerCache as resetGithubViewer } from '../clients/github'
import { resetViewerCache as resetGitlabViewer } from '../clients/gitlab'
import { handle } from './guard'

const kind = z.enum(['gitlab', 'github', 'jira'])

function resetViewers(): void {
  resetGithubViewer()
  resetGitlabViewer()
}

export function registerAccessHandlers(): void {
  // The token is checked against the service and saved encrypted. It never comes back to the window.
  handle(
    CH.accessSave,
    z.object({ kind, host: z.string().min(1).max(253), token: z.string().min(1).max(4096), email: z.string().max(320).optional() }),
    async (i): Promise<Result<string>> => {
      const r = await saveAccess(i.kind, i.host, { token: i.token, email: i.email })
      resetViewers() // a new token may belong to another account
      return r.ok ? { ok: true, value: r.user } : r
    }
  )
  handle(CH.accessRemove, z.object({ kind, host: z.string().max(253) }), async (i) => {
    await removeAccess(i.kind, i.host)
    resetViewers()
  })
}
