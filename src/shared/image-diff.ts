// The picture diff: which files have a preview, and what the main process sends for it.

/** The image types that the window can draw, with their MIME type. SVG stays out, because it is text and the diff shows its lines. */
const PREVIEW_MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  cur: 'image/x-icon',
  avif: 'image/avif'
}

/** The largest picture that the app sends to the window, for each side. A bigger one shows its size only. */
export const MAX_PREVIEW_BYTES = 10 * 1024 * 1024

/** The MIME type of a picture that the window can draw, or null for any other file. */
export function previewMime(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  return PREVIEW_MIME[name.slice(dot + 1).toLowerCase()] ?? null
}

/** How a changed picture shows: the two pictures next to each other, a divider that swipes over them, or one faded over the other. */
export type ImageView = 'side' | 'swipe' | 'onion'
export const IMAGE_VIEWS: readonly ImageView[] = ['side', 'swipe', 'onion']

/** One side of a changed picture. `url` is null when the picture is too large to send. */
export interface ImageSide {
  bytes: number
  url: string | null
}

/** The old and the new picture of a file. A side is null when the file has no such side, as for an added or a deleted file. */
export interface ImageDiffData {
  old: ImageSide | null
  new: ImageSide | null
}

/** A size such as `12.4 KB`. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** The change in size between two pictures, such as `+1.2 KB` or `-300 B`. An empty text means no change. */
export function sizeDelta(oldBytes: number, newBytes: number): string {
  const d = newBytes - oldBytes
  if (d === 0) return ''
  return `${d > 0 ? '+' : '-'}${formatBytes(Math.abs(d))}`
}
