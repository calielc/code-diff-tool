import { useCallback, useEffect, useRef, useState } from 'react'
import type { LaunchRequest } from '@shared/launch'
import type { ToolStatus } from '@shared/types'
import { api } from './api'
import { applyTheme } from './theme'
import { loadPrefs } from './prefs'
import { loadViewedCommits } from './viewed-store'
import { nav } from './nav'
import { setOpenReviewHandler, startControlBridge } from './control'
import { DevReader } from './features/DevReader'
import { Home } from './features/Home'
import { Prerequisites } from './features/Prerequisites'
import { ReviewView } from './features/ReviewView'

type Screen = { name: 'prereq' } | { name: 'home' } | { name: 'review'; slug: string }

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen | null>(null)
  const [status, setStatus] = useState<ToolStatus | null>(null)
  const [dev, setDev] = useState(false)
  // The saved view settings are read before any screen opens, so that every screen starts from its saved state.
  const [prefsReady, setPrefsReady] = useState(false)
  useEffect(() => void Promise.all([loadPrefs(), loadViewedCommits()]).then(() => setPrefsReady(true)), [])

  useEffect(() => api.events.onOpenDev(() => setDev(true)), [])
  // An outside tool (an MCP client) can ask this window for its state and for changes to the viewed marks, when the owner allows it in the menu.
  useEffect(() => startControlBridge(), [])
  // The tool open_review shows a review the way a double click on its row does.
  const openForControl = useRef<(slug: string) => Promise<string | null>>(async () => 'The window is not ready.')
  useEffect(() => {
    setOpenReviewHandler((slug) => openForControl.current(slug))
    return () => setOpenReviewHandler(null)
  }, [])
  // The Back and Forward buttons of the mouse walk through the places, as in a browser. A dialog that is open keeps them.
  useEffect(() => {
    const onMouse = (e: MouseEvent): void => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      if (document.querySelector('.modal-back')) return
      if (e.button === 3) nav.back()
      else nav.forward()
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  }, [])
  // A place that the buttons walk to opens its screen.
  useEffect(
    () =>
      nav.subscribe((p) => {
        setDev(false)
        setScreen(p.screen === 'review' && p.slug ? { name: 'review', slug: p.slug } : { name: 'home' })
      }),
    []
  )
  const toHome = (): void => {
    nav.go({ screen: 'home', slug: null, homeTab: nav.current.homeTab, reviewTab: null, file: null })
    setScreen({ name: 'home' })
  }
  const toReview = (slug: string): void => {
    nav.go({ screen: 'review', slug, homeTab: nav.current.homeTab, reviewTab: null, file: null })
    setScreen({ name: 'review', slug })
  }
  // A review does not open while a prerequisite is missing, as on the Home screen. The check reads the newest state.
  openForControl.current = async (slug) => {
    const blocked =
      status?.rows.find((r) => r.required && r.state !== 'ready')?.name ??
      (status?.rows.some((r) => r.forge && r.state === 'ready') === false ? 'GitLab or GitHub access' : null)
    if (!status || blocked) return `The app cannot open a review yet: ${blocked ?? 'it is still checking its tools'} is not ready.`
    await api.reviews.open(slug)
    toReview(slug)
    return null
  }
  // Settings > Prerequisites… in the menu opens the Prerequisites screen from any screen.
  useEffect(
    () =>
      api.events.onOpenPrereq(() => {
        setDev(false)
        toPrereq()
      }),
    []
  )

  // The saved theme applies at once, and a choice in the Theme menu applies to the open page.
  useEffect(() => {
    void api.theme.get().then(applyTheme)
    return api.theme.onSet(applyTheme)
  }, [])

  // A request from outside the app (a second start, or a codediff:// link) opens the New review form, filled in.
  const [launch, setLaunch] = useState<LaunchRequest | null>(null)
  const takeLaunch = useCallback(() => {
    void api.launch.take().then((r) => {
      if (r) {
        setLaunch(r)
        setDev(false)
        setScreen((s) => (s && s.name === 'prereq' ? s : { name: 'home' }))
        if (nav.current.screen !== 'home') nav.go({ screen: 'home', slug: null, homeTab: nav.current.homeTab, reviewTab: null, file: null })
      }
    })
  }, [])
  useEffect(() => {
    takeLaunch()
    return api.launch.onNew(takeLaunch)
  }, [takeLaunch])

  // At every start the Prerequisites screen shows in place of Home when a required item is not ready (file 07 section 3.1).
  useEffect(() => {
    void api.app.checkTools().then((s) => {
      setStatus(s)
      setScreen(s.ready ? { name: 'home' } : { name: 'prereq' })
    })
  }, [])

  const toPrereq = (): void => {
    void api.app.checkTools().then(setStatus)
    setScreen({ name: 'prereq' })
  }

  if (dev) return <DevReader onClose={() => setDev(false)} />
  if (!screen || !prefsReady) return <div className="page muted">Checking tools…</div>
  if (screen.name === 'review') {
    return <ReviewView slug={screen.slug} onHome={toHome} onOpenPrereq={toPrereq} />
  }
  // A missing git, a missing root, or no ready forge access stops the opening of reviews (file 07 section 3.4).
  const problem = status?.rows.find((r) => r.required && r.state !== 'ready')
  const forgeReady = status?.rows.some((r) => r.forge && r.state === 'ready')
  const blocked = problem ? problem.name : forgeReady === false ? 'GitLab or GitHub access' : null
  // The Prerequisites show as a dialog over Home, at the start when a requirement is missing and from the Settings menu.
  return (
    <>
      <Home
        blocked={blocked}
        paused={screen.name === 'prereq'}
        launch={launch}
        onLaunchUsed={() => setLaunch(null)}
        onOpenPrereq={toPrereq}
        onOpenReview={toReview}
      />
      {screen.name === 'prereq' && (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label="Prerequisites">
          <div className="modal prereq">
            <Prerequisites atStart={true} onDone={() => setScreen({ name: 'home' })} onContinueAnyway={() => setScreen({ name: 'home' })} />
          </div>
        </div>
      )}
    </>
  )
}
