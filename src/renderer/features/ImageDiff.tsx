import { useEffect, useState } from 'react'
import type { FileStatus } from '@shared/diff'
import { formatBytes, sizeDelta, type ImageDiffData, type ImageSide, type ImageView } from '@shared/image-diff'
import { api } from '../api'

interface Props {
  slug: string
  mr: string
  path: string
  oldPath: string
  status: FileStatus
  /** Side by side, a swipe divider, or onion skin. The last two need both pictures, so an added or a deleted file shows side by side. */
  view: ImageView
  /** The commit whose change shows, or the last commit of a range that starts after `from`. Null is the whole change. */
  sha: string | null
  from?: string
}

/** The old and the new picture of a file, side by side, with the size of each. */
export function ImageDiff(props: Props): React.JSX.Element {
  const { slug, mr, path, oldPath, status, sha, from } = props
  const key = `${slug}|${mr}|${path}|${oldPath}|${status}|${sha ?? ''}|${from ?? ''}`
  const [state, setState] = useState<{ key: string; data: ImageDiffData | null; error: string | null } | null>(null)
  useEffect(() => {
    let live = true
    void api.images.read({ slug, mr, path, oldPath, status, ...(sha ? { sha } : {}), ...(from ? { from } : {}) }).then((res) => {
      if (live) setState({ key, data: res.ok ? res.value : null, error: res.ok ? null : res.error })
    })
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!state || state.key !== key) return <p className="note">Loading the picture…</p>
  if (!state.data) return <p className="note">Binary file, no text diff. {state.error}</p>
  const { old: before, new: after } = state.data
  if (props.view !== 'side' && before?.url && after?.url) return <Overlay view={props.view} before={before} after={after} />
  return (
    <div className="imgdiff" data-testid="image-diff">
      <ImagePane title="Before" side={before} empty={status === 'A' ? 'Added in this change' : 'Not found'} tone="del" />
      <ImagePane
        title="After"
        side={after}
        empty={status === 'D' ? 'Deleted in this change' : 'Not found'}
        tone="add"
        delta={before && after ? sizeDelta(before.bytes, after.bytes) : ''}
      />
    </div>
  )
}

function ImagePane(props: { title: string; side: ImageSide | null; empty: string; tone: 'add' | 'del'; delta?: string }): React.JSX.Element {
  const { side } = props
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [broken, setBroken] = useState(false)
  return (
    <figure className={`imgpane ${props.tone}`} data-testid={`image-${props.title.toLowerCase()}`}>
      <figcaption>
        <strong>{props.title}</strong>
        {side && (
          <span className="imgmeta">
            {dims ? `${dims.w} × ${dims.h} · ` : ''}
            {formatBytes(side.bytes)}
            {props.delta ? ` (${props.delta})` : ''}
          </span>
        )}
      </figcaption>
      <div className="imgframe">
        {!side ? (
          <span className="note">{props.empty}</span>
        ) : !side.url ? (
          <span className="note">Too large to show ({formatBytes(side.bytes)}).</span>
        ) : broken ? (
          <span className="note">The window cannot draw this picture.</span>
        ) : (
          <img
            src={side.url}
            alt={`${props.title} picture`}
            onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setBroken(true)}
          />
        )}
      </div>
    </figure>
  )
}

/** Both pictures in the same place. Swipe cuts the old one at a divider, and onion skin fades the new one over the old one. */
function Overlay(props: { view: 'swipe' | 'onion'; before: ImageSide; after: ImageSide }): React.JSX.Element {
  const [pos, setPos] = useState(50)
  const { view, before, after } = props
  const swipe = view === 'swipe'
  return (
    <div className="imgdiff overlay" data-testid="image-diff">
      <div className="imgpane">
        <div className="imgslider">
          <span className="imgmeta">Before</span>
          <input
            type="range"
            min={0}
            max={100}
            value={pos}
            aria-label={swipe ? 'Position of the divider' : 'Opacity of the new picture'}
            data-testid="image-slider"
            onChange={(e) => setPos(Number(e.target.value))}
          />
          <span className="imgmeta">After</span>
          <span className="imgmeta">{sizeDelta(before.bytes, after.bytes)}</span>
        </div>
        <div className="imgframe">
          <div className="imgstack">
            <img src={before.url!} alt="Before picture" />
            <img
              src={after.url!}
              alt="After picture"
              style={swipe ? { clipPath: `inset(0 0 0 ${pos}%)` } : { opacity: pos / 100 }}
              data-testid="image-after-layer"
            />
            {swipe && <span className="imgdivider" style={{ left: `${pos}%` }} aria-hidden="true" />}
          </div>
        </div>
      </div>
    </div>
  )
}
