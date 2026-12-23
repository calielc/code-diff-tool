import type { BuiltMr } from '@shared/review'

/** The local changes of the open review, as a table under the remote changes. Adding and removing go through the Edit review dialog. */
export function LocalChanges(props: { mrs: BuiltMr[] }): React.JSX.Element {
  return (
    <section className="localchanges" data-testid="local-changes">
      <div className="localtitle">
        <h3>Local changes</h3>
        <span className="chip">{props.mrs.length}</span>
      </div>
      {props.mrs.length === 0 ? (
        <p className="muted">No local changes in this review. Use Edit review to add a repo or a worktree on this machine.</p>
      ) : (
        <table className="reviews localgrid" data-testid="local-table">
          <thead>
            <tr>
              <th>Change</th>
              <th>Repo</th>
              <th>Branch</th>
              <th>Base</th>
              <th>Behind</th>
              <th>Files</th>
              <th>Lines</th>
              <th>Head</th>
            </tr>
          </thead>
          <tbody>
            {props.mrs.map((m) => {
              const info = m.snapshot.info
              const add = m.files.reduce((n, f) => n + f.levels.raw.add, 0)
              const del = m.files.reduce((n, f) => n + f.levels.raw.del, 0)
              return (
                <tr key={m.key} data-testid={`local-${m.key}`}>
                  <td className="mono">!{info.ref.iid}</td>
                  <td title={info.ref.project}>{m.repo}</td>
                  <td className="mono">{info.sourceBranch}</td>
                  <td className="mono">{info.targetBranch}</td>
                  <td>{info.behindTarget ?? ''}</td>
                  <td>{m.files.length}</td>
                  <td>
                    <span className="plus">+{add}</span> <span className="minus">−{del}</span>
                  </td>
                  <td className="mono">{info.diffRefs.head.slice(0, 7)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
