/**
 * The rows of `viewed-commits.csv`. One row is one file in one commit: the commit SHA, a comma and the file path.
 * A second file of the same commit is a second row. The window and the IPC use the key `commit:<path>@<sha>` (see `viewed-commits.ts`),
 * and this module turns a key into a row and a row into a key.
 */
export const VIEWED_CSV_HEADER = 'sha,path'

const KEY = /^commit:(.+)@([0-9a-f]{40,64})$/s
const ROW = /^"?([0-9a-f]{40,64})"?,(.*)$/s

/** A path with a comma, a quote or spaces at its ends goes in double quotes, and a quote inside it is doubled. */
const quote = (path: string): string => (/[",]|^\s|\s$/.test(path) ? `"${path.replace(/"/g, '""')}"` : path)

/** The row of a key, or null when the key is not a commit mark or its path has a line break, which a row cannot hold. */
export function keyToRow(key: string): string | null {
  const m = KEY.exec(key)
  if (!m || /[\r\n]/.test(m[1])) return null
  return `${m[2]},${quote(m[1])}`
}

/** The key of a row, or null when the row is the header, empty or damaged. */
export function rowToKey(row: string): string | null {
  const m = ROW.exec(row.endsWith('\r') ? row.slice(0, -1) : row)
  if (!m) return null
  let path = m[2]
  if (path.startsWith('"')) {
    if (path.length < 2 || !path.endsWith('"')) return null
    path = path.slice(1, -1).replace(/""/g, '"')
  }
  return path === '' ? null : `commit:${path}@${m[1]}`
}

/** The keys of a whole file. A line that is not a row is left out. */
export function parseViewedCsv(text: string): Set<string> {
  const keys = new Set<string>()
  // A spreadsheet may add a byte order mark at the start of the file.
  for (const line of text.replace(/^\uFEFF/, '').split('\n')) {
    const key = rowToKey(line)
    if (key !== null) keys.add(key)
  }
  return keys
}

/** The whole file for a set of keys: the header and the rows, ordered by commit and then by path, each row ending with a line break. */
export function formatViewedCsv(keys: Iterable<string>): string {
  const rows = [...keys].map(keyToRow).filter((r): r is string => r !== null)
  rows.sort()
  return `${VIEWED_CSV_HEADER}\n${rows.map((r) => `${r}\n`).join('')}`
}
