import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Block, Inline } from '@shared/comments'
import { parseMarkdown } from '@shared/comments'
import type { MrStateKey } from '@shared/mr-table'
import type { Person } from '@shared/provider'
import { fullDateTime, relativeTime } from '@shared/relative-time'
import { api } from '../api'

/** A date and time as people say it, such as `5 minutes ago`. The full date and time shows when the pointer rests on it. */
export function When(props: { iso: string; className?: string }): React.JSX.Element {
  return (
    <span className={props.className} title={fullDateTime(props.iso)}>
      {relativeTime(props.iso)}
    </span>
  )
}

/** The first letters of the first two words of the name, upper case. */
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?'

// The main process downloads the pictures and gives data URLs, because the content policy allows no remote images.
const pictures = new Map<string, string | null>()
const asked = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

/** Asks the main process once for each picture that was not asked for yet. The avatars re-render when the pictures arrive. */
export function useAvatars(people: Record<string, Person>): void {
  useEffect(() => {
    const urls = [...new Set(Object.values(people).flatMap((p) => (p.avatarUrl && !asked.has(p.avatarUrl) ? [p.avatarUrl] : [])))]
    if (urls.length === 0) return
    urls.forEach((u) => asked.add(u))
    void api.people.avatars(urls).then((found) => {
      Object.entries(found).forEach(([url, data]) => pictures.set(url, data))
      version++
      listeners.forEach((l) => l())
    })
  }, [people])
}

/** A round 22 px avatar with the picture when the main process has one, and the initials when not. */
export function Avatar(props: { user: string; people: Record<string, Person>; viewer: string }): React.JSX.Element {
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => version
  )
  const [failed, setFailed] = useState(false)
  const p = props.people[props.user]
  const name = p?.name || props.user
  const tip = `${name} (@${props.user})${props.user === props.viewer ? ', you' : ''}`
  const picture = p?.avatarUrl ? pictures.get(p.avatarUrl) : null
  return (
    <span className="avatar" data-user={props.user} title={tip} role="img" aria-label={tip}>
      {picture && !failed ? <img src={picture} alt="" draggable={false} onError={() => setFailed(true)} /> : initials(name)}
    </span>
  )
}

function Inlines({ items }: { items: Inline[] }): React.JSX.Element {
  return (
    <>
      {items.map((it, i) => {
        if (it.kind === 'code') return <code key={i}>{it.text}</code>
        if (it.kind === 'bold') return <strong key={i}>{it.text}</strong>
        if (it.kind === 'link') {
          return (
            <a key={i} href={it.href} onClick={(e) => (e.preventDefault(), void api.system.openExternal(it.href))}>
              {it.text}
            </a>
          )
        }
        return <span key={i}>{it.text}</span>
      })}
    </>
  )
}

/** The small Markdown subset. All text is escaped by React. Only http and https links are links. */
export function Markdown({ text }: { text: string }): React.JSX.Element {
  const blocks: Block[] = parseMarkdown(text)
  return (
    <div className="md">
      {blocks.map((b, i) => {
        if (b.kind === 'heading') {
          const Tag = `h${Math.min(6, b.level)}` as 'h3'
          return (
            <Tag key={i}>
              <Inlines items={b.inline} />
            </Tag>
          )
        }
        if (b.kind === 'list') {
          return (
            <ul key={i}>
              {b.items.map((it, j) => (
                <li key={j}>
                  <Inlines items={it} />
                </li>
              ))}
            </ul>
          )
        }
        return (
          <p key={i}>
            {b.lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                <Inlines items={l} />
              </span>
            ))}
          </p>
        )
      })}
    </div>
  )
}

export type StateIconKind = MrStateKey | 'automerge' | 'conflicts'

/** The icons of the change states and their marks, drawn as lines on a 16 by 16 grid. */
const STATE_ICON: Record<StateIconKind, React.JSX.Element> = {
  draft: <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.3" />,
  opened: (
    <>
      <circle cx="4" cy="3.5" r="1.8" />
      <circle cx="4" cy="12.5" r="1.8" />
      <circle cx="12" cy="12.5" r="1.8" />
      <path d="M4 5.3v5.4M12 10.7V6a2.5 2.5 0 0 0-2.5-2.5H8M9.8 1.7L8 3.5l1.8 1.8" />
    </>
  ),
  merged: (
    <>
      <circle cx="4" cy="3.5" r="1.8" />
      <circle cx="4" cy="12.5" r="1.8" />
      <circle cx="12" cy="8" r="1.8" />
      <path d="M4 5.3v5.4M4 5.3C4.5 7.5 6.5 8 10.2 8" />
    </>
  ),
  closed: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" />
    </>
  ),
  automerge: <path d="M9 1.5L3.5 9h4L7 14.5 12.5 7h-4z" />,
  conflicts: <path d="M8 2.2l6.3 11.3H1.7zM8 6.3v3.4M8 11.6v.1" />
}

export function StateIcon(props: { kind: StateIconKind }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {STATE_ICON[props.kind]}
    </svg>
  )
}
