import { z } from 'zod'
import { CH } from '@shared/channels'
import { changeViewedCommits, readViewedCommits } from '../services/viewed-store'
import { handle } from './guard'

const keys = z.array(z.string().startsWith('commit:').max(4000)).max(50_000)

export function registerViewedHandlers(): void {
  handle(CH.viewedGet, null, () => readViewedCommits())
  handle(CH.viewedChange, z.object({ add: keys, remove: keys }), ({ add, remove }) => changeViewedCommits(add, remove))
}
