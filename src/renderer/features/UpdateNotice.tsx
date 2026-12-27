import { useEffect, useState } from 'react'
import type { UpdateState } from '@shared/update'
import { api } from '../api'

/** A small notice at the bottom left when a newer version is there. Later hides it until the next start or the next version. */
export function UpdateNotice(): React.JSX.Element | null {
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [hidden, setHidden] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  useEffect(() => {
    const off = api.update.onChanged(setUpdate)
    void api.update.get().then((u) => setUpdate((now) => now ?? u))
    return off
  }, [])
  if (!update || hidden === `${update.version} ${update.status}`) return null
  const ready = update.status === 'ready'
  return (
    <div className="updatenotice" role="status" data-testid="update-notice">
      <span>{ready ? `Version ${update.version} is ready.` : `Version ${update.version} is available.`}</span>
      {ready ? (
        <button
          className="primary"
          data-testid="update-restart"
          disabled={restarting}
          title="Close the app, install the update and start again. An AI run that still works is stopped."
          onClick={() => {
            setRestarting(true)
            void api.update.install().catch(() => setRestarting(false))
          }}
        >
          {restarting ? 'Restarting…' : 'Restart to update'}
        </button>
      ) : (
        <button
          className="primary"
          data-testid="update-page"
          title="Open the page of the release in the browser"
          onClick={() => void api.system.openExternal(update.page)}
        >
          Download
        </button>
      )}
      <button
        data-testid="update-later"
        title={ready ? 'Hide this. The update installs when you close the app.' : 'Hide this until the next start'}
        onClick={() => setHidden(`${update.version} ${update.status}`)}
      >
        Later
      </button>
    </div>
  )
}
