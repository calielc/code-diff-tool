import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { VIEWED_CSV_HEADER, formatViewedCsv, keyToRow, parseViewedCsv } from '@shared/viewed-csv'

/**
 * The file of the viewed commits, `viewed-commits.csv`. This class has no dependency on Electron, so a test can give it a temporary folder.
 *
 * The app is the only writer, so the marks are read once and kept in memory. A file that is deleted while the app runs is noticed at the next change.
 * Edits by hand belong to the time when the app is closed.
 * A mark that is added goes to the end of the file as one row, with no read
 * and no rewrite. A mark that is taken away rewrites the file through a temporary file and a rename. Writes go one at a time.
 */
export class ViewedFile {
  private marks: Set<string> | null = null
  private endsWithBreak = true
  private exists = false
  private queue: Promise<unknown> = Promise.resolve()

  /** `legacyPath` is the JSON file of an older version. It is read when the CSV is not there, and renamed after it was copied. */
  constructor(
    private readonly path: string,
    private readonly legacyPath: string
  ) {}

  /** The keys of every viewed commit. A read waits for the writes that are open. */
  async read(): Promise<string[]> {
    return this.serial(async () => [...(await this.load())])
  }

  /** Adds and removes marks. Only the changes are sent, so two reviews never overwrite each other's marks. */
  change(add: string[], remove: string[]): Promise<void> {
    return this.serial(async () => {
      await this.forgetIfDeleted()
      // The change goes into a copy. The copy replaces the marks only after the write worked, so a failed write leaves memory and file alike.
      const next = new Set(await this.load())
      const gone = remove.filter((k) => next.delete(k))
      const added = add.filter((k) => keyToRow(k) !== null && !next.has(k))
      added.forEach((k) => next.add(k))
      if (gone.length > 0) await this.rewrite(next)
      else if (added.length > 0) await this.append(added)
      else return
      this.marks = next
    })
  }

  /** When the file was deleted while the app runs, the marks are forgotten, as the delete meant. The next mark starts a new file with its header. */
  private async forgetIfDeleted(): Promise<void> {
    if (!this.marks || !this.exists) return
    try {
      await stat(this.path)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      this.marks = new Set()
      this.exists = false
    }
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async load(): Promise<Set<string>> {
    if (this.marks) return this.marks
    let text: string | null = null
    try {
      text = await readFile(this.path, 'utf8')
    } catch (e) {
      // A file that is there and cannot be read stops the write, so a rewrite never replaces what the app could not read.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (text !== null) {
      // An empty file has no header yet, so the first mark writes it.
      this.exists = text.trim() !== ''
      this.endsWithBreak = text === '' || text.endsWith('\n')
      return (this.marks = parseViewedCsv(text))
    }
    return (this.marks = await this.migrate())
  }

  /** The file of an older version held the keys as JSON. The marks move into the CSV, and the old file is renamed, not deleted. */
  private async migrate(): Promise<Set<string>> {
    let list: unknown[]
    try {
      const parsed: unknown = JSON.parse(await readFile(this.legacyPath, 'utf8'))
      list =
        typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { commits?: unknown }).commits)
          ? (parsed as { commits: unknown[] }).commits
          : []
    } catch {
      return new Set()
    }
    const marks = new Set(list.filter((k): k is string => typeof k === 'string' && keyToRow(k) !== null))
    await this.rewrite(marks)
    await rename(this.legacyPath, `${this.legacyPath}.migrated`).catch(() => undefined)
    return marks
  }

  private async rewrite(marks: Set<string>): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(tmp, formatViewedCsv(marks), 'utf8')
    await rename(tmp, this.path)
    this.exists = true
    this.endsWithBreak = true
  }

  private async append(keys: string[]): Promise<void> {
    const rows = keys.map((k) => `${keyToRow(k)}\n`).join('')
    if (!this.exists) {
      // A new file starts with its header, also when the folder is there already.
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(this.path, `${VIEWED_CSV_HEADER}\n${rows}`, 'utf8')
      this.exists = true
    } else {
      // A file that someone edited by hand may end without a line break, and the first new row would then join the last old one.
      await appendFile(this.path, (this.endsWithBreak ? '' : '\n') + rows, 'utf8')
    }
    this.endsWithBreak = true
  }
}
