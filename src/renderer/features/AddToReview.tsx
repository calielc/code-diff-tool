import { useState } from 'react'
import type { LaunchRequest } from '@shared/launch'
import { api } from '../api'

/** A request names an existing review, from outside the app or from the lists of changes: show what it brings, and add it when the reviewer agrees. */
export function AddToReview(props: { request: LaunchRequest; label: string; onClose: () => void; onDone: (slug: string) => void }): React.JSX.Element {
  const { request } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const add = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const hasWork = request.mrs.length > 0 || request.issues.length > 0 || request.title !== ''
    // Spec files only: there is nothing for the review file to merge, so the files go in alone.
    if (hasWork) {
      const r = await api.reviews.addTo({ slug: request.review, urls: request.mrs.join('\n'), issues: request.issues.join('\n'), title: request.title })
      // A request that brings only what the review holds already is not an error when it also brings spec files.
      if (!r.ok && !(request.specs && r.error.startsWith('Everything you gave'))) {
        setBusy(false)
        return setError(r.error)
      }
    }
    if (request.specs) {
      const f = await api.issues.addFiles(request.review, request.specs.pick)
      if (!f.ok) {
        setBusy(false)
        return setError(f.error)
      }
    }
    setBusy(false)
    props.onDone(request.review)
  }

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Add to review" onKeyDown={(e) => e.key === 'Escape' && props.onClose()}>
      <div className="modal">
        <header>
          <h2>
            Add to review <span className="mono">{props.label}</span>
          </h2>
          <button aria-label="Close" onClick={props.onClose}>
            ×
          </button>
        </header>
        <p className="muted">These will be added to the existing review. What the review holds now stays.</p>
        {request.mrs.length > 0 && (
          <>
            <strong>Changes</strong>
            <ul className="mono small" data-testid="add-changes">
              {request.mrs.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </>
        )}
        {request.title !== '' && (
          <p>
            <strong>Title</strong> <span data-testid="add-title">{request.title}</span>
          </p>
        )}
        {request.specs && (
          <>
            <strong>Spec files</strong>
            <ul className="mono small" data-testid="add-specs">
              {request.specs.names.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </>
        )}
        {request.issues.length > 0 && (
          <>
            <strong>Issues</strong>
            <ul className="mono small" data-testid="add-issues">
              {request.issues.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </>
        )}
        {error && (
          <div className="detail bad-text" data-testid="add-error">
            {error}
          </div>
        )}
        <footer>
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" data-testid="add-confirm" disabled={busy} onClick={() => void add()}>
            {busy ? 'Adding…' : 'Add and open'}
          </button>
        </footer>
      </div>
    </div>
  )
}
