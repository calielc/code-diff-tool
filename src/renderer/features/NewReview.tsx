import { useEffect, useMemo, useState } from 'react'
import { itemsOf, localLines, type LocalGroup } from '@shared/local'
import {
  ID_MAX,
  MAX_ISSUES,
  MAX_URLS,
  parseIssueBox,
  parseUrlBox,
  idTakenMessage,
  reviewWithId,
  slugFromName,
  suggestReviewName,
  TITLE_MAX,
  type BuildResult,
  type CheckResult
} from '@shared/review'
import type { LaunchRequest } from '@shared/launch'
import { api } from '../api'
import { LocalPicker } from './LocalPicker'

export function NewReview(props: {
  initial?: LaunchRequest | null
  /** True when the form runs the check at once, as for a request from outside the app. Changes that the reviewer ticked wait for the reviewer. */
  autoCheck?: boolean
  /** Edit a review that exists: the form starts with what the review holds, and saving makes the review hold what the form shows. */
  edit?: { slug: string; result: BuildResult; drafts: Record<string, number> }
  onClose: () => void
  onCreated: (slug: string) => void
}): React.JSX.Element {
  const edit = props.edit
  const heldRemote = edit?.result.mrs.filter((m) => m.snapshot.info.ref.provider !== 'local') ?? []
  const heldLocal = edit?.result.mrs.filter((m) => m.snapshot.info.ref.provider === 'local') ?? []
  const [urls, setUrls] = useState(() => (edit ? heldRemote.map((m) => m.snapshot.info.url).join('\n') : (props.initial?.mrs.join('\n') ?? '')))
  const [locals, setLocals] = useState<LocalGroup[]>([])
  const [baseline, setBaseline] = useState<string | null>(null)
  const heldFiles = edit?.result.issues.filter((i) => i.source === 'file') ?? []
  const [dropFiles, setDropFiles] = useState<string[]>([])
  const [issues, setIssues] = useState(() =>
    edit
      ? edit.result.issues
          .filter((i) => i.source === 'jira')
          .map((i) => i.key)
          .join('\n')
      : (props.initial?.issues.join('\n') ?? '')
  )
  // Spec files picked in the dialog: a token for the main process, and the names to show.
  const [specs, setSpecs] = useState<{ pick: string; names: string[] } | null>(() => (edit ? null : (props.initial?.specs ?? null)))
  const [fileProblems, setFileProblems] = useState<{ slug: string; list: string[] } | null>(null)
  const [id, setId] = useState(() => {
    if (edit) return edit.result.id
    const initial = props.initial
    if (!initial) {
      return ''
    }
    return (
      initial.id || suggestReviewName({ issueKeys: parseIssueBox(initial.issues.join('\n')).keys, refs: parseUrlBox(initial.mrs.join('\n')).refs })
    ).slice(0, ID_MAX)
  })
  // The title is optional. A request from outside may bring one.
  const [title, setTitle] = useState(() => (edit ? (edit.result.title ?? '') : (props.initial?.title ?? '').slice(0, TITLE_MAX)))
  const [existing, setExisting] = useState<string[]>([])
  const [others, setOthers] = useState<{ slug: string; id: string }[]>([])
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checked, setChecked] = useState<CheckResult | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  // The folders that were ticked join the pasted URLs as lines, so the check and the creation read both the same way.
  const allUrls = [urls, ...localLines(locals)].filter((l) => l.trim() !== '').join('\n')
  const parsedUrls = useMemo(() => parseUrlBox(allUrls), [allUrls])
  const parsedIssues = useMemo(() => parseIssueBox(issues), [issues])

  // Field messages. An empty field shows its message only after a press of "Check".
  const urlMessages: string[] = [...parsedUrls.errors.map((e) => e.message)]
  if (submitted && allUrls.trim() === '') urlMessages.push('Enter at least one change request URL.')
  if (parsedUrls.refs.length > MAX_URLS) urlMessages.push(`Send 1 to ${MAX_URLS} URLs.`)
  const issueMessages: string[] = [...parsedIssues.errors]
  if (parsedIssues.keys.length > MAX_ISSUES) issueMessages.push(`Send 1 to ${MAX_ISSUES} issue keys or URLs.`)
  const suggested = suggestReviewName({ issueKeys: parsedIssues.keys, refs: parsedUrls.refs })
  const effectiveId = (id.trim() || suggested).slice(0, ID_MAX)
  const slug = edit ? edit.slug : slugFromName(effectiveId, existing)
  // Two reviews never share an ID. A review that is edited may keep its own.
  const idClash = reviewWithId(effectiveId, others, edit?.slug) !== null
  const hasFieldError = urlMessages.length > 0 || issueMessages.length > 0 || effectiveId === '' || allUrls.trim() === '' || idClash

  const state = JSON.stringify([allUrls, issues, id, title, dropFiles])
  const dirty = edit ? baseline !== null && baseline !== state : allUrls.trim() !== '' || issues.trim() !== '' || id.trim() !== '' || title.trim() !== ''
  const close = (): void => (dirty && !checked ? setConfirmDiscard(true) : props.onClose())

  const check = async (taken: string[] = existing): Promise<void> => {
    setSubmitted(true)
    setError(null)
    if (hasFieldError) return
    setBusy(true)
    const r = await api.reviews.check({ urls: allUrls, issues, slug: edit ? edit.slug : slugFromName(effectiveId, taken), edit: edit !== undefined })
    setBusy(false)
    if (r.ok) setChecked(r.value)
    else setError(r.error)
  }

  // The slug of a new review is free among the reviews that exist. A request from outside the app then runs the check at once, and leaves Create to the reviewer. Ticked changes only fill the form, so the reviewer can add a name and issues first.
  // Editing: each repo of the local changes is read again, so its worktrees and branches show with the held ones ticked.
  useEffect(() => {
    if (!edit) return
    let live = true
    void (async () => {
      const groups = new Map<string, LocalGroup>()
      for (const m of heldLocal) {
        const ref = m.snapshot.info.ref
        const read = await api.local.inspect(ref.project)
        // A folder that git cannot read any more still shows, so saving does not drop its change without a word.
        const info = read.ok
          ? read.value
          : { root: ref.project, name: m.repo, picked: ref.project, defaultBranch: ref.base ?? null, branches: ref.base ? [ref.base] : [], worktrees: [] }
        const group = groups.get(info.root) ?? { info, items: itemsOf(info).map((x) => ({ ...x, checked: false })) }
        const base = ref.base ?? info.defaultBranch ?? ''
        const held = { checked: true, base, uncommitted: ref.uncommitted === true }
        const at = group.items.findIndex((x) => x.path === ref.project && x.branch === (ref.branch ?? null))
        if (at >= 0) group.items[at] = { ...group.items[at], ...held }
        else group.items.push({ path: ref.project, branch: ref.branch ?? null, kind: ref.project === info.root ? 'branch' : 'worktree', ...held })
        groups.set(info.root, group)
      }
      if (!live) return
      const list = [...groups.values()]
      setLocals(list)
      setBaseline(JSON.stringify([[urls, ...localLines(list)].filter((l) => l.trim() !== '').join('\n'), issues, id, title, []]))
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    void api.reviews.list().then((list) => {
      setOthers(list.map((r) => ({ slug: r.slug, id: r.id })))
      if (edit) return
      const taken = list.map((r) => r.slug)
      setExisting(taken)
      if (props.initial && props.autoCheck) void check(taken)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const create = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r = await api.reviews.create({
      urls: allUrls,
      issues,
      slug,
      id: effectiveId,
      title: title.trim(),
      overwrite: edit !== undefined,
      pick: specs?.pick,
      edit: edit !== undefined,
      dropFiles
    })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    const refused = Object.entries(r.value.problems).map(([name, why]) => `${name}: ${why}`)
    // A refused file is shown before the review opens, so it is not lost silently.
    if (refused.length > 0) setFileProblems({ slug: r.value.slug, list: refused })
    else props.onCreated(r.value.slug)
  }

  // Enter runs the next step. Shift, Ctrl, Alt or Cmd with Enter adds a new line. The keys never reach the page behind the dialog.
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') return close()
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    const target = e.target as HTMLElement
    if (target.tagName === 'BUTTON') return
    e.stopPropagation()
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) {
      if (target instanceof HTMLTextAreaElement) {
        e.preventDefault()
        target.setRangeText('\n', target.selectionStart, target.selectionEnd, 'end')
        target.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return
    }
    e.preventDefault()
    if (busy) return
    if (checked) void create()
    else void check()
  }

  const stays = new Set(checked?.mrs.filter((m) => !m.skipped).map((m) => m.key) ?? [])
  const removed = edit ? [...edit.result.mrs.map((m) => m.key).filter((k) => !stays.has(k)), ...dropFiles] : []
  const lostDrafts = removed.reduce((n, k) => n + (edit?.drafts[k] ?? 0), 0)
  const included = checked?.mrs.filter((m) => !m.skipped).length ?? 0
  const skipped = (checked?.mrs.length ?? 0) - included

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={edit ? 'Edit review' : 'New review'} onKeyDown={onKey}>
      <div className="modal">
        <header>
          <h2>{edit ? 'Edit review' : 'New review'}</h2>
          <button aria-label="Close" onClick={close}>
            ×
          </button>
        </header>

        {!checked ? (
          <div className="body">
            <label className="field">
              <strong>ID</strong>
              <input
                autoFocus
                data-testid="id"
                maxLength={ID_MAX}
                value={id}
                placeholder={suggested ? `Defaults to ${suggested}` : 'ID of the review'}
                onChange={(e) => setId(e.target.value)}
              />
              {idClash && (
                <span className="bad-text" data-testid="id-taken">
                  {idTakenMessage(effectiveId)}
                </span>
              )}
              {submitted && effectiveId === '' && (
                <span className="bad-text" data-testid="id-error">
                  Enter an ID, or add an issue or a change.
                </span>
              )}
            </label>

            <label className="field">
              <strong>Title (optional)</strong>
              <input
                data-testid="title"
                maxLength={TITLE_MAX}
                value={title}
                placeholder="A few words about the review"
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <label className="field">
              <strong>Jira issues (optional)</strong>
              <textarea rows={2} data-testid="issues" value={issues} placeholder="PROJ-2813" onChange={(e) => setIssues(e.target.value)} />
              <span className="muted">A key such as PROJ-2813, or a Jira URL. One per line.</span>
              <span className="specrow">
                <button type="button" data-testid="pick-specs" onClick={async (e) => (e.preventDefault(), setSpecs(await api.issues.pickFiles()))}>
                  Add spec files…
                </button>
                {specs ? (
                  <span className="small" data-testid="spec-names">
                    {specs.names.join(', ')}{' '}
                    <button type="button" className="link" onClick={() => setSpecs(null)}>
                      Clear
                    </button>
                  </span>
                ) : (
                  <span className="muted small">A .md, .txt or .html file with the spec. It counts as an issue.</span>
                )}
              </span>
              {heldFiles.length > 0 && (
                <span className="heldspecs" data-testid="held-specs">
                  {heldFiles.map((f) => (
                    <span key={f.key} className={dropFiles.includes(f.key) ? 'heldspec gone' : 'heldspec'}>
                      <span className="mono">{f.key}</span>
                      <button
                        type="button"
                        className="link"
                        onClick={() => setDropFiles((d) => (d.includes(f.key) ? d.filter((k) => k !== f.key) : [...d, f.key]))}
                      >
                        {dropFiles.includes(f.key) ? 'Keep' : 'Remove'}
                      </button>
                    </span>
                  ))}
                </span>
              )}
              {parsedIssues.merged > 0 && <span className="muted">{parsedIssues.merged} merged into the same key.</span>}
              {issueMessages.map((m) => (
                <span key={m} className="bad-text">
                  {m}
                </span>
              ))}
            </label>

            <label className="field">
              <span className="labelrow">
                <strong>Remote changes</strong>
                <span className={parsedUrls.refs.length > MAX_URLS ? 'bad-text' : 'muted'}>
                  {parsedUrls.refs.length} of {MAX_URLS}
                </span>
              </span>
              <textarea
                data-testid="urls"
                rows={4}
                value={urls}
                placeholder="https://gitlab.com/<group>/<repository>/-/merge_requests/<number> or https://github.com/<owner>/<repository>/pull/<number>"
                onChange={(e) => setUrls(e.target.value)}
              />
              <span className="muted">One URL per line.</span>
              {parsedUrls.duplicates > 0 && (
                <span className="muted">
                  {parsedUrls.duplicates} {parsedUrls.duplicates === 1 ? 'duplicate' : 'duplicates'} ignored.
                </span>
              )}
              {urlMessages.map((m) => (
                <span key={m} className="bad-text" data-testid="url-error">
                  {m}
                </span>
              ))}
            </label>

            <LocalPicker groups={locals} onChange={setLocals} />

            {error && (
              <div className="detail bad-text" data-testid="check-error">
                {error}
              </div>
            )}
          </div>
        ) : (
          <div className="body">
            <ul className="checklist mono" data-testid="check-list">
              {checked.mrs.map((m) => (
                <li key={m.key} className={m.skipped ? 'muted' : ''}>
                  <span className={m.skipped ? '' : 'ok-text'}>{m.skipped ? '–' : '✓'}</span>{' '}
                  {m.skipped ? `${m.key} (skipped: ${m.skipped})` : `${m.key} (${m.state}${m.draft ? ', draft' : ''})`} {m.title}
                </li>
              ))}
            </ul>
            <p data-testid="check-summary">
              {included} {included === 1 ? 'change' : 'changes'} will be in the review, {skipped} skipped.
            </p>
            {edit && removed.length > 0 && (
              <p className="bad-text" data-testid="check-removed">
                Leaving the review: {removed.join(', ')}.
                {lostDrafts > 0 && ` ${lostDrafts} unsent ${lostDrafts === 1 ? 'draft' : 'drafts'} of ${removed.length === 1 ? 'it' : 'them'} will be deleted.`}
              </p>
            )}
            {error && <div className="detail bad-text">{error}</div>}
          </div>
        )}

        {fileProblems && (
          <div className="banner warn" data-testid="file-problems">
            The review was created. These files were not added:
            {fileProblems.list.map((p) => (
              <div key={p}>{p}</div>
            ))}
            <button onClick={() => props.onCreated(fileProblems.slug)}>Open the review</button>
          </div>
        )}
        <footer>
          <span className="grow" />
          <button onClick={checked ? () => setChecked(null) : close}>{checked ? 'Back' : 'Cancel'}</button>
          {!checked ? (
            <button className="primary" data-testid="check" disabled={busy || parsedUrls.refs.length > MAX_URLS} onClick={() => void check()}>
              {busy ? `Reading ${parsedUrls.refs.length}…` : 'Check'}
            </button>
          ) : (
            <button className="primary" data-testid="create" disabled={busy} onClick={() => void create()}>
              {edit ? 'Save changes' : 'Create and open'}
            </button>
          )}
        </footer>

        {confirmDiscard && (
          <div className="modal-back inner" role="dialog" aria-label="Discard this review?">
            <div className="modal narrow">
              <h2>Discard this review?</h2>
              <footer>
                <span className="grow" />
                <button autoFocus onClick={() => setConfirmDiscard(false)}>
                  Keep editing
                </button>
                <button className="danger" onClick={props.onClose}>
                  Discard
                </button>
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
