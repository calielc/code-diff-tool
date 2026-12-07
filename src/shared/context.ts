// How many unchanged lines show around a change in the Inline and Split layouts.
import type { LineObj } from './diff'

export type ContextSetting = 1 | 3 | 5 | 7 | 9 | 'all'
export const CONTEXT_CHOICES: ContextSetting[] = [1, 3, 5, 7, 9, 'all']
/** The context of the built hunks. A setting of 3 shows them as they are. */
export const BUILT_CONTEXT = 3

export function parseContext(v: unknown): ContextSetting {
  return CONTEXT_CHOICES.find((c) => c === v) ?? BUILT_CONTEXT
}

/**
 * Group lines into hunks with `context` unchanged lines around each change. Two changes with at most 2 x `context` unchanged lines between them share a hunk.
 * An infinite context makes one hunk of all the lines, and no change makes no hunk.
 */
export function groupHunks(lines: LineObj[], context: number): LineObj[][] {
  const hunks: LineObj[][] = []
  let previousEnd = 0
  let index = 0
  while (index < lines.length) {
    if (lines[index].t === ' ') {
      index++
      continue
    }
    const start = Math.max(previousEnd, index - context)
    let lastChange = index
    let scan = index
    while (scan < lines.length && scan - lastChange <= 2 * context + 1) {
      if (lines[scan].t !== ' ') lastChange = scan
      scan++
    }
    const end = Math.min(lines.length, lastChange + context + 1)
    hunks.push(lines.slice(start, end))
    previousEnd = end
    index = end
  }
  return hunks
}

/**
 * The hunks of a file with another context than the built 3. A smaller context cuts the hunks, and a larger one takes the unchanged lines from the new file,
 * which numbers them by the old and new lines before them. The lines of the hunks stay the same objects. Without the text of the new file a larger context cannot grow, so the hunks stay.
 */
export function withContext(hunks: LineObj[][], newLines: string[] | null, context: ContextSetting): LineObj[][] {
  if (context === BUILT_CONTEXT || hunks.length === 0) return hunks
  const size = context === 'all' ? Infinity : context
  if (size < BUILT_CONTEXT) return hunks.flatMap((h) => groupHunks(h, size))
  if (!newLines) return hunks

  const out: LineObj[][] = []
  let seq: LineObj[] = []
  let lastO = 0
  let lastN = 0
  const skip = (count: number): void => {
    lastO += count
    lastN += count
  }
  const fill = (count: number): void => {
    for (let i = 0; i < count && lastN < newLines.length; i++) {
      lastO++
      lastN++
      seq.push({ t: ' ', o: lastO, n: lastN, x: newLines[lastN - 1] })
    }
  }
  const flush = (): void => {
    out.push(...groupHunks(seq, size))
    seq = []
  }

  hunks.forEach((h, i) => {
    const firstN = h.find((l) => l.n !== null)?.n ?? lastN + 1
    const gap = Math.max(0, firstN - 1 - lastN)
    if (gap > 2 * size || (i === 0 && gap > size)) {
      // Too far from the last change to join it: the end of the last hunk, then the start of this one
      const after = i > 0 ? size : 0
      fill(after)
      flush()
      skip(gap - after - size)
      fill(size)
    } else {
      fill(gap)
    }
    for (const l of h) {
      seq.push(l)
      if (l.o !== null) lastO = l.o
      if (l.n !== null) lastN = l.n
    }
  })
  fill(size === Infinity ? newLines.length : size)
  flush()
  return out
}
