import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ViewedFile } from '../src/main/services/viewed-file'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

let dir: string
let csv: string
let json: string
const open = (): ViewedFile => new ViewedFile(csv, json)
const lines = (): string[] => readFileSync(csv, 'utf8').split('\n')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codediff-viewed-'))
  csv = join(dir, 'data', 'viewed-commits.csv')
  json = join(dir, 'data', 'viewed-commits.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('the file of the viewed commits', () => {
  it('starts empty, and makes the file with its header at the first mark', async () => {
    const file = open()
    expect(await file.read()).toEqual([])
    expect(existsSync(csv)).toBe(false)

    await file.change([`commit:a.txt@${A}`], [])

    expect(readFileSync(csv, 'utf8')).toBe(`sha,path\n${A},a.txt\n`)
  })

  it('starts the file with its header also when the folder is there already', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })

    await open().change([`commit:a.txt@${A}`], [])

    expect(lines()).toEqual(['sha,path', `${A},a.txt`, ''])
  })

  it('adds a mark as one new row at the end, and a second file of the same commit is a second row', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`], [])
    await file.change([`commit:b.txt@${A}`, `commit:a.txt@${B}`], [])

    expect(lines()).toEqual(['sha,path', `${A},a.txt`, `${A},b.txt`, `${B},a.txt`, ''])
  })

  it('does not write a mark twice', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`], [])
    await file.change([`commit:a.txt@${A}`, `commit:a.txt@${A}`], [])

    expect(lines().filter((l) => l === `${A},a.txt`)).toHaveLength(1)
  })

  it('takes a mark away and keeps the others', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`, `commit:b.txt@${A}`, `commit:a.txt@${B}`], [])
    await file.change([], [`commit:b.txt@${A}`])

    expect(lines()).toEqual(['sha,path', `${A},a.txt`, `${B},a.txt`, ''])
    expect((await file.read()).sort()).toEqual([`commit:a.txt@${A}`, `commit:a.txt@${B}`].sort())
  })

  it('ignores the removal of a mark that is not there, and writes nothing', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`], [])
    const before = readFileSync(csv, 'utf8')
    await file.change([], [`commit:zzz.txt@${B}`])
    expect(readFileSync(csv, 'utf8')).toBe(before)
  })

  it('reads the marks of a file that is there when it starts', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `sha,path\n${A},a.txt\n${B},"x, y.md"\n`)

    expect((await open().read()).sort()).toEqual([`commit:a.txt@${A}`, `commit:x, y.md@${B}`].sort())
  })

  it('keeps a row apart from the last row of a file that someone edited and left with no line break', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `sha,path\n${A},a.txt`)
    const file = open()

    await file.change([`commit:b.txt@${A}`], [])

    expect(lines()).toEqual(['sha,path', `${A},a.txt`, `${A},b.txt`, ''])
  })

  it('reads a file with Windows line breaks and leaves out a damaged row', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `sha,path\r\n${A},a.txt\r\ngarbage\r\n`)

    expect(await open().read()).toEqual([`commit:a.txt@${A}`])
  })

  it('loses no mark when many changes come at the same time', async () => {
    const file = open()
    await Promise.all(Array.from({ length: 40 }, (_, i) => file.change([`commit:f${i}.txt@${A}`], i % 5 === 0 ? [`commit:f${i - 5}.txt@${A}`] : [])))

    const kept = (await file.read()).length
    expect(kept).toBe(40 - 7) // the marks of f0, f5, ... f30 are taken away after they were added
    expect(lines().filter((l) => l.startsWith(A))).toHaveLength(kept)
  })

  it('moves the marks of the JSON file of an older version into the CSV, and renames that file instead of deleting it', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(json, JSON.stringify({ schemaVersion: 1, commits: [`commit:a.txt@${A}`, `commit:docs/x, y.md@${B}`, 'junk'] }))

    const marks = await open().read()

    expect(marks.sort()).toEqual([`commit:a.txt@${A}`, `commit:docs/x, y.md@${B}`].sort())
    expect(readFileSync(csv, 'utf8')).toBe(`sha,path\n${A},a.txt\n${B},"docs/x, y.md"\n`)
    expect(existsSync(json)).toBe(false)
    expect(existsSync(`${json}.migrated`)).toBe(true)
  })

  it('does not read the old JSON file again once the CSV is there', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `sha,path\n${A},a.txt\n`)
    writeFileSync(json, JSON.stringify({ commits: [`commit:old.txt@${B}`] }))

    expect(await open().read()).toEqual([`commit:a.txt@${A}`])
  })

  it.skipIf(process.platform === 'win32')('stops a write when the file is there and cannot be read, so it never replaces what it could not read', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `sha,path\n${A},a.txt\n`)
    chmodSync(csv, 0o000)
    try {
      if (process.getuid?.() === 0) return // root reads any file
      const file = open()
      await expect(file.change([], [`commit:a.txt@${A}`])).rejects.toThrow()
    } finally {
      chmodSync(csv, 0o600)
    }
    expect(readFileSync(csv, 'utf8')).toBe(`sha,path\n${A},a.txt\n`)
  })

  it('keeps the marks as they were when a write fails, so the same change can be tried again', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`], [])
    rmSync(csv)
    mkdirSync(csv) // a folder where the file should be, so the rename of a rewrite fails
    await expect(file.change([], [`commit:a.txt@${A}`])).rejects.toThrow()
    expect(await file.read()).toEqual([`commit:a.txt@${A}`])

    rmSync(csv, { recursive: true })
    writeFileSync(csv, `sha,path\n${A},a.txt\n`)
    await file.change([], [`commit:a.txt@${A}`])
    expect(readFileSync(csv, 'utf8')).toBe('sha,path\n')
  })

  it('forgets the marks and starts a new file with its header when the file was deleted while the app runs', async () => {
    const file = open()
    await file.change([`commit:a.txt@${A}`], [])
    rmSync(csv)

    await file.change([`commit:b.txt@${B}`], [])

    expect(readFileSync(csv, 'utf8')).toBe(`sha,path\n${B},b.txt\n`)
    expect(await file.read()).toEqual([`commit:b.txt@${B}`])
  })

  it('writes the header first when the file is there but empty', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, '')

    await open().change([`commit:a.txt@${A}`], [])

    expect(readFileSync(csv, 'utf8')).toBe(`sha,path\n${A},a.txt\n`)
  })

  it('reads a file that a spreadsheet saved with a byte order mark and a quoted commit', async () => {
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(csv, `\uFEFFsha,path\r\n"${A}",a.txt\r\n${B},b.txt\r\n`)

    expect((await open().read()).sort()).toEqual([`commit:a.txt@${A}`, `commit:b.txt@${B}`])
  })
})
