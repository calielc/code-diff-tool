import { describe, expect, it } from 'vitest'
import { VIEWED_CSV_HEADER, formatViewedCsv, keyToRow, parseViewedCsv, rowToKey } from '../src/shared/viewed-csv'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

describe('a key and a row', () => {
  it('puts the commit first and the file path after a comma', () => {
    expect(keyToRow(`commit:src/a.txt@${A}`)).toBe(`${A},src/a.txt`)
  })

  it('puts a path with a comma or a quote in double quotes and doubles the quote', () => {
    expect(keyToRow(`commit:docs/notes, final.md@${A}`)).toBe(`${A},"docs/notes, final.md"`)
    expect(keyToRow(`commit:say "hi".txt@${A}`)).toBe(`${A},"say ""hi"".txt"`)
  })

  it('keeps a path that holds an at sign, because the commit is the last part', () => {
    const key = `commit:node_modules/@scope/pkg/index.js@${A}`
    expect(keyToRow(key)).toBe(`${A},node_modules/@scope/pkg/index.js`)
    expect(rowToKey(keyToRow(key) as string)).toBe(key)
  })

  it.each([`commit:src/a.txt@${A}`, `commit:docs/notes, final.md@${A}`, `commit:say "hi".txt@${A}`, `commit: lead and trail @${B}`, `commit:é/ü.ts@${A}`])(
    'gives the same key back for %s',
    (key) => {
      expect(rowToKey(keyToRow(key) as string)).toBe(key)
    }
  )

  it('also works for a SHA of 64 characters', () => {
    const long = 'c'.repeat(64)
    expect(rowToKey(keyToRow(`commit:x.ts@${long}`) as string)).toBe(`commit:x.ts@${long}`)
  })

  it.each([`commit:a\nb.txt@${A}`, `commit:a\rb.txt@${A}`, 'commit:a.txt@nothex', `mr:1|a.txt@${A}`, 'nonsense', ''])('has no row for %j', (key) => {
    expect(keyToRow(key)).toBeNull()
  })

  it.each([VIEWED_CSV_HEADER, '', `${A},`, `${A},"open`, 'zzz,a.txt', `${A}`])('has no key for the row %j', (row) => {
    expect(rowToKey(row)).toBeNull()
  })

  it('reads a row that ends with a carriage return, as a file from Windows has', () => {
    expect(rowToKey(`${A},src/a.txt\r`)).toBe(`commit:src/a.txt@${A}`)
  })
})

describe('a whole file', () => {
  it('has the header, and one row for each file of a commit', () => {
    const text = formatViewedCsv([`commit:b.txt@${A}`, `commit:a.txt@${A}`, `commit:a.txt@${B}`])
    expect(text).toBe(`${VIEWED_CSV_HEADER}\n${A},a.txt\n${A},b.txt\n${B},a.txt\n`)
  })

  it('reads back what it wrote, and leaves out the header, empty lines and damaged lines', () => {
    const keys = [`commit:a.txt@${A}`, `commit:docs/x, y.md@${B}`]
    const text = `${formatViewedCsv(keys)}\nnot a row\n\n${A},a.txt\n`
    expect([...parseViewedCsv(text)].sort()).toEqual(keys.sort())
  })

  it('leaves out a key that cannot be a row', () => {
    expect(formatViewedCsv([`commit:a\nb@${A}`, 'junk'])).toBe(`${VIEWED_CSV_HEADER}\n`)
  })
})
