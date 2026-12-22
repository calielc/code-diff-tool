import type { LineObj } from './diff'

export type ChangeKind = 'add' | 'del' | 'mod'

/** One block of changed lines of a hunk: the lines `from` to `to` of the hunk, with no unchanged line between them. */
export interface ChangeBlock {
  from: number
  to: number
  kind: ChangeKind
}

export function changeBlocks(hunk: LineObj[]): ChangeBlock[] {
  const blocks: ChangeBlock[] = []
  hunk.forEach((l, i) => {
    if (l.t === ' ') return
    const kind: ChangeKind = l.t === '+' ? 'add' : 'del'
    const last = blocks[blocks.length - 1]
    if (last && last.to === i - 1) {
      last.to = i
      if (last.kind !== kind) last.kind = 'mod'
    } else blocks.push({ from: i, to: i, kind })
  })
  return blocks
}

/** A block of change as the Final view shows it: the removed lines sit before the line `before` of the new file. */
export interface FinalBlock {
  kind: ChangeKind
  removed: LineObj[]
  /** The line of the new file where the block starts. It is one past the last line for a removal at the end. */
  before: number
  /** The last added line of the block, or null when it added none. */
  end: number | null
}

export function finalBlocks(hunks: LineObj[][], lineCount: number): FinalBlock[] {
  return hunks.flatMap((hunk) =>
    changeBlocks(hunk).map(({ from, to, kind }): FinalBlock => {
      const lines = hunk.slice(from, to + 1)
      const added = lines.flatMap((l) => (l.t === '+' && l.n !== null ? [l.n] : []))
      const next = hunk.slice(to + 1).find((l) => l.n !== null)?.n
      const prior =
        hunk
          .slice(0, from)
          .reverse()
          .find((l) => l.n !== null)?.n ?? 0
      return {
        kind,
        removed: lines.filter((l) => l.t === '-'),
        before: added[0] ?? next ?? Math.min(prior + 1, lineCount + 1),
        end: added.length > 0 ? added[added.length - 1] : null
      }
    })
  )
}
