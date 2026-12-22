import { describe, expect, it } from 'vitest'
import { changeBlocks, finalBlocks } from '../src/shared/change-runs'
import type { LineObj } from '../src/shared/diff'

const ctx = (o: number, n: number): LineObj => ({ t: ' ', o, n, x: '' })
const add = (n: number): LineObj => ({ t: '+', o: null, n, x: '' })
const del = (o: number): LineObj => ({ t: '-', o, n: null, x: '' })

describe('changeBlocks', () => {
  it('keeps two blocks of one hunk apart, and names each kind', () => {
    expect(changeBlocks([del(1), add(1), add(2), ctx(2, 3), add(4), ctx(3, 5), del(4)])).toEqual([
      { from: 0, to: 2, kind: 'mod' },
      { from: 4, to: 4, kind: 'add' },
      { from: 6, to: 6, kind: 'del' }
    ])
  })
})

describe('finalBlocks', () => {
  it('puts a removal at the top before the first line that is left', () => {
    expect(finalBlocks([[del(1), ctx(2, 1)]], 5)).toEqual([{ kind: 'del', removed: [del(1)], before: 1, end: null }])
  })

  it('puts a removal at the end of the file after the last line', () => {
    expect(finalBlocks([[ctx(4, 4), ctx(5, 5), del(6)]], 5)).toEqual([{ kind: 'del', removed: [del(6)], before: 6, end: null }])
  })

  it('starts a replacement at its first added line', () => {
    expect(finalBlocks([[ctx(1, 1), del(2), add(2), add(3), ctx(3, 4)]], 4)).toEqual([{ kind: 'mod', removed: [del(2)], before: 2, end: 3 }])
  })

  it('keeps the removed lines of a file that lost all its lines', () => {
    expect(finalBlocks([[del(1), del(2)]], 0)).toEqual([{ kind: 'del', removed: [del(1), del(2)], before: 1, end: null }])
  })
})
