import { describe, expect, it } from 'vitest'
import type { FileObject, LineObj } from '../src/shared/diff'
import { fingerprintOf } from '../src/shared/viewed-links'

const line = (t: LineObj['t'], x: string, n: number): LineObj => ({ t, o: n, n, x })
function file(lines: LineObj[], path = 'a.cs'): FileObject {
  const level = { hunks: [lines], add: lines.filter((l) => l.t === '+').length, del: lines.filter((l) => l.t === '-').length }
  return { path, oldPath: path, status: 'M', binary: false, generated: false, levels: { raw: level, basic: level, strict: level }, lines: null, oldLines: null }
}

describe('fingerprintOf', () => {
  it('stays the same for the same diff, even when the line numbers move', () => {
    expect(fingerprintOf(file([line('-', 'old', 4), line('+', 'new', 4)]))).toBe(fingerprintOf(file([line('-', 'old', 40), line('+', 'new', 40)])))
  })

  it('changes when a line, a line type or the path changes', () => {
    const base = fingerprintOf(file([line('-', 'old', 4), line('+', 'new', 4)]))
    expect(fingerprintOf(file([line('-', 'old', 4), line('+', 'newer', 4)]))).not.toBe(base)
    expect(fingerprintOf(file([line('+', 'old', 4), line('+', 'new', 4)]))).not.toBe(base)
    expect(fingerprintOf(file([line('-', 'old', 4), line('+', 'new', 4)], 'b.cs'))).not.toBe(base)
    expect(fingerprintOf(file([line('-', 'old', 4), line('+', 'new', 4), line('+', 'more', 5)]))).not.toBe(base)
  })
})
