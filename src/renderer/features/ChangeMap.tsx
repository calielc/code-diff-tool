import { useEffect, useRef, useState } from 'react'
import type { ChangeKind } from '@shared/change-runs'

interface Mark {
  top: number
  height: number
  kind: ChangeKind
}

interface CommentMark {
  top: number
  kind: 'open' | 'resolved' | 'draft'
}

/** Bring a row or a card to the middle of the panel, and flash it. */
function showChange(row: HTMLElement): void {
  row.scrollIntoView({ block: 'center' })
  row.classList.add('flash')
  setTimeout(() => row.classList.remove('flash'), 800)
}

const startsIn = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>('tr[data-change-start]')]
const cardsIn = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>('.thread, .draft')]
const commentKind = (card: HTMLElement): CommentMark['kind'] =>
  card.classList.contains('draft') ? 'draft' : card.dataset.resolved === 'true' ? 'resolved' : 'open'
const COMMENT_TITLE = { open: 'Go to this open comment', resolved: 'Go to this resolved comment', draft: 'Go to this draft comment' }

/**
 * A narrow strip beside the scroll bar of a text diff: a button to the previous change, a mark for each block
 * of change and for each comment at its place in the whole panel, and a button to the next change. It reads the
 * rows and cards that are on the page, so wrapped lines and comment cards move the marks with them. A folder draws
 * only the files near the window, so it has the buttons and no marks.
 */
export function ChangeMap(props: { box: HTMLElement }): React.JSX.Element | null {
  const { box } = props
  const [marks, setMarks] = useState<Mark[]>([])
  const [comments, setComments] = useState<CommentMark[]>([])
  const [shown, setShown] = useState(false)
  const last = useRef<HTMLElement | null>(null)

  const walk = (dir: 1 | -1): void => {
    const view = box.getBoundingClientRect()
    const rows = startsIn(box)
    const below = (el: HTMLElement): boolean => el.getBoundingClientRect().bottom > view.top
    const above = (el: HTMLElement): boolean => el.getBoundingClientRect().top < view.bottom
    // Step from the last block while it is in sight, because the panel cannot scroll the blocks of its last page any higher
    const at = last.current && below(last.current) && above(last.current) ? rows.indexOf(last.current) : -1
    const pick = at >= 0 ? rows[at + dir] : dir > 0 ? rows.find(below) : [...rows].reverse().find(above)
    if (pick) {
      last.current = pick
      showChange(pick)
    } else if (box.querySelector('[data-entry]')) {
      // A folder draws only the files near the window, so go one page on to draw the next ones
      box.scrollBy({ top: dir * box.clientHeight })
    } else if (at >= 0) showChange(rows[at]) // the first or the last block: flash it, so the button does not look dead
  }

  useEffect(() => {
    let frame = 0
    const measure = (): void => {
      const origin = box.getBoundingClientRect().top - box.scrollTop
      setShown(box.querySelector('table.diff') !== null)
      const next = (box.querySelector('[data-entry]') ? [] : startsIn(box)).map((row): Mark => {
        const rows = box.querySelectorAll(`tr[data-change="${row.dataset.change}"]`)
        const top = row.getBoundingClientRect().top
        const bottom = rows[rows.length - 1].getBoundingClientRect().bottom
        return {
          top: ((top - origin) / box.scrollHeight) * 100,
          height: ((bottom - top) / box.scrollHeight) * 100,
          kind: row.dataset.kind as ChangeKind
        }
      })
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
      const talk = (box.querySelector('[data-entry]') ? [] : cardsIn(box)).map((card): CommentMark => ({
        top: ((card.getBoundingClientRect().top - origin) / box.scrollHeight) * 100,
        kind: commentKind(card)
      }))
      setComments((old) => (JSON.stringify(old) === JSON.stringify(talk) ? old : talk))
    }
    const later = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const size = new ResizeObserver(later)
    const watch = (): void => {
      size.disconnect()
      size.observe(box)
      for (const child of box.children) size.observe(child)
      later()
    }
    const tree = new MutationObserver(watch)
    // A new Changes level can move a mark on a row that stays, and a thread can be resolved in place, so those attributes are watched too
    tree.observe(box, { childList: true, subtree: true, attributeFilter: ['data-change', 'data-change-start', 'data-kind', 'data-resolved'] })
    watch()
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      tree.disconnect()
    }
  }, [box])

  if (!shown) return null
  return (
    <div className="changemap" data-testid="change-map">
      <button className="changestep" data-testid="prev-change" title="Previous change" aria-label="Previous change" onClick={() => walk(-1)}>
        ▲
      </button>
      <div className="changetrack" aria-hidden="true">
        {marks.map((m, i) => (
          <button
            key={i}
            tabIndex={-1}
            className={'changemark ' + m.kind}
            data-testid="change-mark"
            title="Go to this change"
            style={{ top: m.top + '%', height: m.height + '%' }}
            onClick={() => {
              const row = startsIn(box)[i]
              if (row) {
                last.current = row
                showChange(row)
              }
            }}
          />
        ))}
        {comments.map((m, i) => (
          <button
            key={'c' + i}
            tabIndex={-1}
            className={'commentmark ' + m.kind}
            data-testid="comment-mark"
            title={COMMENT_TITLE[m.kind]}
            style={{ top: m.top + '%' }}
            onClick={() => {
              const card = cardsIn(box)[i]
              if (card) showChange(card.closest('tr') ?? card)
            }}
          />
        ))}
      </div>
      <button className="changestep" data-testid="next-change" title="Next change" aria-label="Next change" onClick={() => walk(1)}>
        ▼
      </button>
    </div>
  )
}
