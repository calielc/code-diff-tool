import type { FileObject } from './diff'
import { viewedId } from './sections'

export interface LinkedEntry {
  id: string
  /** The change that owns the file in Linear. Null in Stacked. */
  mrKey: string | null
  /** The changes of the part, in Stacked. */
  partMrs: string[]
  path: string
}

/** A part of the Stacked view. Its files have the id `cb:<id>|<path>`. */
export interface LinkedPart {
  id: string
  mrs: string[]
}

export const stackedId = (partId: string, path: string): string => `cb:${partId}|${path}`

/**
 * The ids to add when a file is marked as viewed, or to remove when the mark is taken away.
 * A stacked file links to the same path in every change of its part. A mark on a change alone stays on that change,
 * but its removal also removes the stacked file of every part that holds the change.
 */
export function linkedViewedIds(entry: LinkedEntry, on: boolean, parts: LinkedPart[]): string[] {
  if (entry.mrKey === null) {
    return [entry.id, ...entry.partMrs.map((mr) => viewedId(mr, entry.path))]
  }
  if (on) {
    return [entry.id]
  }
  const mrKey = entry.mrKey
  return [entry.id, ...parts.filter((p) => p.mrs.includes(mrKey)).map((p) => stackedId(p.id, entry.path))]
}

/** A short string that changes when the diff of the file changes, so a viewed mark can tell that its file moved on. Line numbers are left out on purpose. */
export function fingerprintOf(file: FileObject): string {
  let h = 5381
  const mix = (text: string): void => {
    for (let i = 0; i < text.length; i++) {
      h = ((h << 5) + h + text.charCodeAt(i)) | 0
    }
  }
  mix(`${file.status}|${file.path}|${file.oldPath}`)
  for (const hunk of file.levels.raw.hunks) {
    for (const line of hunk) {
      mix(line.t + line.x + '\n')
    }
    mix('\u0000')
  }
  return `${file.levels.raw.add}/${file.levels.raw.del}/${(h >>> 0).toString(36)}`
}
