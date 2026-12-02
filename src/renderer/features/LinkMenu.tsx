import { useEffect, useState } from 'react'
import { api } from '../api'

/** The web address under the pointer: a link, or an element that opens one and has a `data-link` attribute. Only http and https addresses count. */
export function linkAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const el = target.closest('a[href], [data-link]')
  const url = el?.getAttribute('data-link') || el?.getAttribute('href') || ''
  return /^https?:\/\//i.test(url) ? url : null
}

/** The menu of a right click on a link, as in a browser: open it outside the app, or copy its address. */
export function LinkMenu(): React.JSX.Element | null {
  const [menu, setMenu] = useState<{ url: string; x: number; y: number } | null>(null)

  useEffect(() => {
    const onContext = (e: MouseEvent): void => {
      const url = linkAt(e.target)
      if (!url) return setMenu(null)
      e.preventDefault()
      setMenu({ url, x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 80) })
    }
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target instanceof Element && e.target.closest('.linkmenu'))) setMenu(null)
    }
    document.addEventListener('contextmenu', onContext)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('contextmenu', onContext)
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [])

  if (!menu) return null
  return (
    <ul className="linkmenu" role="menu" data-testid="link-menu" style={{ left: menu.x, top: menu.y }}>
      <li role="none">
        <button
          role="menuitem"
          data-testid="link-open"
          onClick={() => {
            void api.system.openExternal(menu.url)
            setMenu(null)
          }}
        >
          Open link in browser
        </button>
      </li>
      <li role="none">
        <button
          role="menuitem"
          data-testid="link-copy"
          onClick={() => {
            void navigator.clipboard.writeText(menu.url).catch(() => undefined)
            setMenu(null)
          }}
        >
          Copy link address
        </button>
      </li>
    </ul>
  )
}
