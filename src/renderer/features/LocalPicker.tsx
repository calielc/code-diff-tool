import { useState } from 'react'
import { itemsOf, type LocalGroup, type LocalItem } from '@shared/local'
import { api } from '../api'

/** The local part of the New review popup and of the Code changes tab: pick a repo or a worktree, then tick the worktrees and branches to review. */
export function LocalPicker(props: { groups: LocalGroup[]; onChange: (groups: LocalGroup[]) => void; title?: boolean }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)

  const add = async (): Promise<void> => {
    setError(null)
    const r = await api.local.pick()
    if (!r) return
    if (!r.ok) return setError(r.error)
    props.onChange([...props.groups.filter((g) => g.info.root !== r.value.root), { info: r.value, items: itemsOf(r.value) }])
  }
  const patch = (root: string, index: number, change: Partial<LocalItem>): void =>
    props.onChange(props.groups.map((g) => (g.info.root === root ? { ...g, items: g.items.map((x, i) => (i === index ? { ...x, ...change } : x)) } : g)))

  return (
    <div className="localpicker" data-testid="local-picker">
      <span className="localtitle">
        {props.title !== false && (
          <>
            <strong>Local changes</strong>
            <span className="grow" />
          </>
        )}
        <button type="button" data-testid="add-local-folder" onClick={() => void add()}>
          Add local folder…
        </button>
      </span>
      {props.groups.length === 0 && <span className="muted">Pick a repo or a worktree on this machine, then tick the worktrees and branches to review.</span>}
      {props.groups.map((g) => (
        <div key={g.info.root} className="localgroup" data-testid="local-group">
          <div className="localhead">
            <strong>{g.info.name}</strong>
            <span className="path muted mono small" title={g.info.root}>
              {g.info.root}
            </span>
            <button type="button" aria-label={`Remove ${g.info.name}`} onClick={() => props.onChange(props.groups.filter((x) => x !== g))}>
              ×
            </button>
          </div>
          {g.items.length === 0 && <span className="muted small">No worktree or branch besides {g.info.defaultBranch ?? 'the default branch'}.</span>}
          {g.items.map((i, index) => (
            <div key={`${i.path}|${i.branch}`} className="localitem" data-testid="local-item">
              <label className="localpick">
                <input type="checkbox" checked={i.checked} onChange={(e) => patch(g.info.root, index, { checked: e.target.checked })} />
                <span className="chip">{i.kind}</span>
                <span className="mono localbranch" title={i.branch ?? undefined}>
                  {i.branch ?? 'detached head'}
                </span>
              </label>
              {i.kind === 'worktree' && (
                <label className="localuncommitted small" title="Also review the files that are changed or new in this folder and not committed yet">
                  <input type="checkbox" checked={i.uncommitted} onChange={(e) => patch(g.info.root, index, { uncommitted: e.target.checked })} /> uncommitted
                </label>
              )}
              <div className="localbase small">
                <span className="muted">Compare against</span>
                <select aria-label={`Base of ${i.branch ?? i.path}`} value={i.base} onChange={(e) => patch(g.info.root, index, { base: e.target.value })}>
                  {g.info.branches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              {i.kind === 'worktree' && (
                <span className="localpath path muted mono small" title={i.path}>
                  {i.path}
                </span>
              )}
            </div>
          ))}
        </div>
      ))}
      {error && <span className="bad-text">{error}</span>}
    </div>
  )
}
