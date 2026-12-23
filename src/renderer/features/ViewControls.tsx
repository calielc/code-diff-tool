import { useEffect, useRef, useState } from 'react'
import { CONTEXT_CHOICES, type ContextSetting } from '@shared/context'
import type { ImageView } from '@shared/image-diff'

export type LayoutName = 'inline' | 'side' | 'full'

const LAYOUTS = [
  ['inline', 'Inline'],
  ['side', 'Split'],
  ['full', 'Final']
] as const

const IMAGE_VIEWS: readonly (readonly [ImageView, string, string])[] = [
  ['side', 'Side by side', 'The old and the new picture next to each other'],
  ['swipe', 'Swipe', 'Drag a divider over the new picture to reveal the old one'],
  ['onion', 'Onion skin', 'Fade between the old and the new picture']
]

type Props =
  | {
      kind: 'text'
      layout: LayoutName
      onLayout(l: LayoutName): void
      context: ContextSetting
      onContext(c: ContextSetting): void
      /** Long lines wrap onto the next row. */
      wrap: boolean
      onWrap(w: boolean): void
      /** The preview choice of a Markdown file. It is left out for a file that has none. */
      preview?: { on: boolean; set(on: boolean): void }
    }
  | { kind: 'image'; view: ImageView; onView(v: ImageView): void }

/** The choice of how a file shows, in its header. The choices depend on the type of the file: lines of text, or a picture. */
export function ViewControls(props: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  if (props.kind === 'image') {
    return (
      <div className="fgroup viewctl" role="group" aria-label="Picture view">
        <span className="seg">
          {IMAGE_VIEWS.map(([id, label, hint]) => (
            <button key={id} className={props.view === id ? 'on' : ''} data-testid={'imageview-' + id} title={hint} onClick={() => props.onView(id)}>
              {label}
            </button>
          ))}
        </span>
      </div>
    )
  }

  const { layout, context } = props
  const previewing = props.preview?.on === true
  const final = layout === 'full' // the button stays, so the header does not jump when the layout changes
  const noContext = final || previewing
  return (
    <div className="fgroup viewctl" role="group" aria-label="Diff view">
      <button
        className={props.wrap ? 'ctxbtn wrapbtn on' : 'ctxbtn wrapbtn'}
        data-testid="wrap-toggle"
        aria-pressed={props.wrap}
        disabled={previewing}
        title={
          props.wrap
            ? 'Long lines wrap onto the next row, and an arrow marks each wrapped row. Click to scroll sideways instead'
            : 'Word wrap: show long lines on several rows instead of scrolling sideways'
        }
        onClick={() => props.onWrap(!props.wrap)}
      >
        Word wrap
      </button>
      <span className="barsep" aria-hidden="true" />
      <span className="seg">
        {LAYOUTS.map(([id, label]) => (
          <button
            key={id}
            className={!previewing && layout === id ? 'on' : ''}
            data-testid={'layout-' + id}
            title={id === 'full' ? 'The new file as it will look, from its first line to its last' : undefined}
            onClick={() => {
              props.preview?.set(false)
              props.onLayout(id)
            }}
          >
            {label}
          </button>
        ))}
        {props.preview && (
          <button
            className={previewing ? 'on' : ''}
            data-testid="layout-preview"
            title="The new Markdown file, rendered"
            onClick={() => props.preview?.set(true)}
          >
            Preview
          </button>
        )}
      </span>
      {
        <span className="ctxwrap" ref={ref}>
          <button
            className={open ? 'ctxbtn on' : 'ctxbtn'}
            data-testid="context-toggle"
            aria-haspopup="listbox"
            aria-expanded={open && !noContext}
            disabled={noContext}
            title={
              previewing
                ? 'Preview shows the rendered file, so the lines around a change do not apply'
                : final
                  ? 'Final shows the whole new file, so the lines around a change do not apply'
                  : `Unchanged lines around a change: ${context === 'all' ? 'all' : context}`
            }
            onClick={() => setOpen(!open)}
          >
            <span data-testid="context-value">{context === 'all' ? 'All' : context}</span> <span aria-hidden="true">▾</span>
          </button>
          {open && !noContext && (
            <div className="ctxmenu" role="listbox" aria-label="Lines of context">
              <div className="ctxhead">Lines around a change</div>
              {CONTEXT_CHOICES.map((c) => (
                <button
                  key={c}
                  role="option"
                  aria-selected={context === c}
                  className={context === c ? 'on' : ''}
                  data-testid={'context-' + c}
                  onClick={() => {
                    props.onContext(c)
                    setOpen(false)
                  }}
                >
                  {c === 'all' ? 'All' : c}
                </button>
              ))}
            </div>
          )}
        </span>
      }
    </div>
  )
}
