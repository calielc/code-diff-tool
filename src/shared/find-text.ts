export interface FindOptions {
  /** Match the case of the query exactly. The default ignores case. */
  caseSensitive?: boolean
  /** A match must not touch a letter, a digit or an underscore on either side. */
  wholeWord?: boolean
}

const WORD = /[\p{L}\p{N}_]/u

function isWordAt(text: string, at: number): boolean {
  return at >= 0 && at < text.length && WORD.test(text[at])
}

/** The start indexes of every match of `query` in `text`. Matches never overlap. An empty query has no match. */
export function findAll(text: string, query: string, options: FindOptions = {}): number[] {
  if (query === '') return []
  const haystack = options.caseSensitive ? text : text.toLowerCase()
  const needle = options.caseSensitive ? query : query.toLowerCase()
  // Lower-casing can change the length of a few characters, and then the indexes no longer fit the text.
  if (haystack.length !== text.length) return []
  const starts: number[] = []
  for (let at = haystack.indexOf(needle); at !== -1;) {
    if (options.wholeWord && (isWordAt(text, at - 1) || isWordAt(text, at + needle.length))) {
      // The candidate touches another word, so the next try starts one character later.
      at = haystack.indexOf(needle, at + 1)
      continue
    }
    starts.push(at)
    at = haystack.indexOf(needle, at + needle.length)
  }
  return starts
}
