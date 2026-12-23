import { useCallback, useEffect, useRef, useState } from 'react'
import { findAll, type FindOptions } from '@shared/find-text'

/** The most searches at once. Each one has its own colour, set in `design.css`. */
const MAX_SEARCHES = 6

/** A range over the characters `from` to `to` of the joined text of some text nodes. */
function rangeOf(nodes: Text[], from: number, to: number): Range | null {
  const range = document.createRange()
  let offset = 0
  let started = false
  for (const node of nodes) {
    const end = offset + node.data.length
    if (!started && from < end) {
      range.setStart(node, from - offset)
      started = true
    }
    if (started && to <= end) {
      range.setEnd(node, to - offset)
      return range
    }
    offset = end
  }
  return null
}

/** Every match of the query in the code cells of the root. A match can cross the pieces of a coloured line. */
function collect(root: HTMLElement, query: string, options: FindOptions): Range[] {
  const ranges: Range[] = []
  for (const cell of root.querySelectorAll('td.code, .mdpreview > *')) {
    const nodes: Text[] = []
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    let text = ''
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      nodes.push(node)
      text += node.data
    }
    for (const start of findAll(text, query, options)) {
      const range = rangeOf(nodes, start, start + query.length)
      if (range) ranges.push(range)
    }
  }
  return ranges
}

interface Search {
  id: number
  query: string
  caseSensitive: boolean
  wholeWord: boolean
}

let nextId = 1
const newSearch = (): Search => ({ id: nextId++, query: '', caseSensitive: false, wholeWord: false })

/** Paints every search in its own colour. A later search is drawn over an earlier one where they overlap. */
function paint(ranges: Range[][], current: number[]): void {
  if (!('highlights' in CSS)) return
  for (let slot = 0; slot < MAX_SEARCHES; slot++) {
    const all = new Highlight(...(ranges[slot] ?? []))
    all.priority = slot
    const at = ranges[slot]?.[current[slot]]
    const now = new Highlight(...(at ? [at] : []))
    now.priority = MAX_SEARCHES + slot
    CSS.highlights.set(`find-${slot}`, all)
    CSS.highlights.set(`find-current-${slot}`, now)
  }
}

function unpaint(): void {
  if (!('highlights' in CSS)) return
  for (let slot = 0; slot < MAX_SEARCHES; slot++) {
    CSS.highlights.delete(`find-${slot}`)
    CSS.highlights.delete(`find-current-${slot}`)
  }
}

function scrollTo(range: Range | undefined): void {
  range?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
}

/**
 * The find bar of the file panel. It holds up to six searches. Each search has its own colour, its own case and whole word options,
 * and its own match counter and arrows. The matches are marked with the CSS highlight API, so the lines of the diff are not changed.
 * They are found again when the code changes, for example when the colours arrive or the layout changes.
 */
export function FindBar(props: { root: () => HTMLElement | null; focusToken: number; onClose: () => void }): React.JSX.Element {
  const [searches, setSearches] = useState<Search[]>(() => [newSearch()])
  const [counts, setCounts] = useState<number[]>([0])
  const [indexes, setIndexes] = useState<number[]>([0])
  const { root: getRoot } = props
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const ranges = useRef<Range[][]>([])
  const indexRef = useRef<number[]>([0])
  // A step by the user scrolls to the match. A change of the code under the bar does not.
  const reveal = useRef<number | null>(null)
  const focusRow = useRef<number | null>(null)

  useEffect(() => {
    inputs.current[0]?.focus()
    inputs.current[0]?.select()
  }, [props.focusToken])

  useEffect(() => {
    if (focusRow.current === null) return
    inputs.current[focusRow.current]?.focus()
    focusRow.current = null
  }, [searches.length])

  const refresh = useCallback(() => {
    const root = getRoot()
    ranges.current = searches.map((s) => (root && s.query ? collect(root, s.query, s) : []))
    indexRef.current = searches.map((_, i) => Math.min(indexRef.current[i] ?? 0, Math.max(0, ranges.current[i].length - 1)))
    setCounts(ranges.current.map((r) => r.length))
    setIndexes(indexRef.current)
    paint(ranges.current, indexRef.current)
    const row = reveal.current
    if (row !== null && ranges.current[row]?.[indexRef.current[row]]) {
      reveal.current = null
      scrollTo(ranges.current[row][indexRef.current[row]])
    }
  }, [getRoot, searches])

  useEffect(() => {
    refresh()
    const root = getRoot()
    if (!root) return
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refresh)
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [refresh, getRoot])

  useEffect(() => unpaint, [])

  const change = (row: number, patch: Partial<Search>): void => {
    indexRef.current[row] = 0
    reveal.current = row
    setSearches((list) => list.map((s, i) => (i === row ? { ...s, ...patch } : s)))
  }

  const add = (): void => {
    if (searches.length >= MAX_SEARCHES) return
    indexRef.current = [...indexRef.current, 0]
    focusRow.current = searches.length
    setSearches((list) => [...list, newSearch()])
  }

  const remove = (row: number): void => {
    if (searches.length === 1) {
      change(0, { query: '' })
      inputs.current[0]?.focus()
      return
    }
    indexRef.current = indexRef.current.filter((_, i) => i !== row)
    inputs.current.splice(row, 1)
    focusRow.current = Math.max(0, row - 1)
    setSearches((list) => list.filter((_, i) => i !== row))
  }

  const step = (row: number, dir: 1 | -1): void => {
    const found = ranges.current[row] ?? []
    if (found.length === 0) return
    const next = (indexRef.current[row] + dir + found.length) % found.length
    indexRef.current = indexRef.current.map((v, i) => (i === row ? next : v))
    setIndexes(indexRef.current)
    paint(ranges.current, indexRef.current)
    scrollTo(found[next])
  }

  const onBarKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      props.onClose()
    }
  }

  const onRowKey =
    (row: number) =>
    (e: React.KeyboardEvent): void => {
      if (e.key !== 'Enter' || (e.target as HTMLElement).tagName !== 'INPUT') return
      e.preventDefault()
      step(row, e.shiftKey ? -1 : 1)
    }

  const last = searches.length - 1
  return (
    <div className="findbar" role="search" data-testid="find-bar" onKeyDown={onBarKey}>
      {searches.map((s, row) => {
        const count = counts[row] ?? 0
        const at = indexes[row] ?? 0
        const n = row + 1
        return (
          <div className="findrow" key={s.id} onKeyDown={onRowKey(row)} data-testid="find-row">
            <span className={`findswatch find-color-${row}`} aria-hidden="true" />
            <input
              ref={(el) => {
                inputs.current[row] = el
              }}
              aria-label={`Find in the file, search ${n}`}
              placeholder="Find in the file"
              value={s.query}
              onChange={(e) => change(row, { query: e.target.value })}
              data-testid="find-input"
            />
            <button
              className={s.caseSensitive ? 'findtoggle on' : 'findtoggle'}
              aria-label={`Match case, search ${n}`}
              aria-pressed={s.caseSensitive}
              title="Match case"
              onClick={() => change(row, { caseSensitive: !s.caseSensitive })}
              data-testid="find-case"
            >
              Aa
            </button>
            <button
              className={s.wholeWord ? 'findtoggle on' : 'findtoggle'}
              aria-label={`Whole word, search ${n}`}
              aria-pressed={s.wholeWord}
              title="Whole word"
              onClick={() => change(row, { wholeWord: !s.wholeWord })}
              data-testid="find-word"
            >
              W
            </button>
            <span className="muted small findcount" data-testid="find-count" aria-live="polite">
              {s.query === '' ? '' : count === 0 ? 'No matches' : `${at + 1} of ${count}`}
            </span>
            <button aria-label={`Previous match, search ${n}`} title="Previous match (Shift+Enter)" disabled={count === 0} onClick={() => step(row, -1)}>
              ↑
            </button>
            <button aria-label={`Next match, search ${n}`} title="Next match (Enter)" disabled={count === 0} onClick={() => step(row, 1)}>
              ↓
            </button>
            <button
              aria-label={searches.length === 1 ? 'Clear the search' : `Remove search ${n}`}
              title={searches.length === 1 ? 'Clear the search' : 'Remove this search'}
              onClick={() => remove(row)}
              data-testid="find-remove"
            >
              ×
            </button>
            <span className="findtail">
              {row === last && (
                <>
                  <button aria-label="Add a search" title="Add a search" disabled={searches.length >= MAX_SEARCHES} onClick={add} data-testid="find-add">
                    + Add
                  </button>
                  <button aria-label="Close find" title="Close (Escape)" onClick={props.onClose} data-testid="find-close">
                    Close
                  </button>
                </>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}
