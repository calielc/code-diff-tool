import { describe, expect, it } from 'vitest'
import { parseContext, withContext } from '../src/shared/context'
import type { LineObj } from '../src/shared/diff'

/** A file of `size` lines. A line in `changed` is replaced: its old line is removed and a new line stands in its place. */
function build(size: number, changed: number[]): { newLines: string[]; hunks: LineObj[][]; all: LineObj[] } {
  const newLines = Array.from({ length: size }, (_, i) => `line ${i + 1}`)
  const all: LineObj[] = []
  for (let n = 1; n <= size; n++) {
    if (changed.includes(n)) {
      all.push({ t: '-', o: n, n: null, x: `old ${n}` })
      all.push({ t: '+', o: null, n, x: newLines[n - 1] })
    } else all.push({ t: ' ', o: n, n, x: newLines[n - 1] })
  }
  // The hunks that the main process builds, with 3 lines of context
  const hunks: LineObj[][] = []
  let from = 0
  while (from < all.length) {
    if (all[from].t === ' ') {
      from++
      continue
    }
    let last = from
    let scan = from
    while (scan < all.length && scan - last <= 7) {
      if (all[scan].t !== ' ') last = scan
      scan++
    }
    hunks.push(all.slice(Math.max(0, from - 3), Math.min(all.length, last + 4)))
    from = Math.min(all.length, last + 4)
  }
  return { newLines, hunks, all }
}

const ns = (h: LineObj[]): (number | null)[] => h.map((l) => l.n)

describe('parseContext', () => {
  it('takes the six choices and falls back to 3', () => {
    expect([1, 3, 5, 7, 9, 'all'].map(parseContext)).toEqual([1, 3, 5, 7, 9, 'all'])
    expect([4, 'x', null, undefined, '5'].map(parseContext)).toEqual([3, 3, 3, 3, 3])
  })
})

describe('withContext', () => {
  it('leaves the built hunks as they are at 3', () => {
    const { hunks, newLines } = build(40, [20])
    expect(withContext(hunks, newLines, 3)).toBe(hunks)
  })

  it('cuts the hunks to 1 line around a change, and splits two changes that are 3 lines apart', () => {
    const { hunks, newLines } = build(40, [10, 14])
    expect(hunks).toHaveLength(1)
    const cut = withContext(hunks, newLines, 1)
    expect(cut).toHaveLength(2)
    expect(ns(cut[0])).toEqual([9, null, 10, 11])
    expect(ns(cut[1])).toEqual([13, null, 14, 15])
  })

  it('grows to 5 lines from the new file, with the old line numbers beside them', () => {
    const { hunks, newLines } = build(40, [20])
    const [h] = withContext(hunks, newLines, 5)
    expect(h.filter((l) => l.t === ' ' && (l.n as number) < 20).map((l) => l.n)).toEqual([15, 16, 17, 18, 19])
    expect(h.filter((l) => l.t === ' ' && (l.n as number) > 20).map((l) => l.n)).toEqual([21, 22, 23, 24, 25])
    expect(h.find((l) => l.n === 16)).toEqual({ t: ' ', o: 16, n: 16, x: 'line 16' })
    expect(h.find((l) => l.n === 24)).toMatchObject({ o: 24, x: 'line 24' })
  })

  it('keeps the lines of the hunks as the same objects, and takes the old numbers after an added line', () => {
    const newLines = ['a', 'b', 'X', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k']
    const hunk: LineObj[] = [
      { t: ' ', o: 1, n: 1, x: 'a' },
      { t: ' ', o: 2, n: 2, x: 'b' },
      { t: '+', o: null, n: 3, x: 'X' },
      { t: ' ', o: 3, n: 4, x: 'c' },
      { t: ' ', o: 4, n: 5, x: 'd' },
      { t: ' ', o: 5, n: 6, x: 'e' }
    ]
    const [h] = withContext([hunk], newLines, 5)
    expect(h.slice(0, 6)).toEqual(hunk)
    expect(h[2]).toBe(hunk[2])
    // 5 lines of context after the added line: the 3 of the hunk and 2 more, numbered by the old lines before them
    expect(h.slice(6).map((l) => [l.o, l.n])).toEqual([
      [6, 7],
      [7, 8]
    ])
  })

  it('joins two changes that the larger context brings together, and keeps two that are far apart', () => {
    const near = build(60, [20, 31])
    expect(near.hunks).toHaveLength(2)
    expect(withContext(near.hunks, near.newLines, 5)).toHaveLength(1)
    const far = build(80, [20, 50])
    const grown = withContext(far.hunks, far.newLines, 5)
    expect(grown).toHaveLength(2)
    expect(ns(grown[0]).at(-1)).toBe(25)
    expect(ns(grown[1])[0]).toBe(45)
  })

  it('shows the whole file as one hunk with All', () => {
    const { hunks, newLines, all } = build(40, [10, 30])
    const [h, ...rest] = withContext(hunks, newLines, 'all')
    expect(rest).toHaveLength(0)
    expect(h.map((l) => [l.t, l.o, l.n])).toEqual(all.map((l) => [l.t, l.o, l.n]))
  })

  it('stops at the start and at the end of the file', () => {
    const { hunks, newLines } = build(8, [2, 7])
    const [h] = withContext(hunks, newLines, 9)
    expect(h.filter((l) => l.n !== null).map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('cannot grow without the text of the new file', () => {
    const { hunks } = build(40, [20])
    expect(withContext(hunks, null, 9)).toBe(hunks)
    expect(withContext([], ['a'], 9)).toEqual([])
  })
})
