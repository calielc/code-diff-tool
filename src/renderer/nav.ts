import { useEffect, useRef } from 'react'
import { NavHistory, type PlaceField } from '@shared/nav-history'

/** The history of the places of this window. The buttons Back and Forward of the mouse walk through it. */
export const nav = new NavHistory({ screen: 'home', slug: null, homeTab: null, reviewTab: null, file: null })

/**
 * Keeps one part of the place in step with a screen. The screen tells the history when its value changes. After a Back or a Forward the history
 * tells the screen, also when the screen opens later, and the screen takes the value.
 */
export function useNavField(field: PlaceField, value: string | null, apply: (v: string) => void): void {
  const applyRef = useRef(apply)
  applyRef.current = apply
  const valueRef = useRef(value)
  valueRef.current = value
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      const want = nav.current[field]
      if (want !== null && want !== value) {
        applyRef.current(want)
        return
      }
    }
    nav.note(field, value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  useEffect(
    () =>
      nav.subscribe((place) => {
        const want = place[field]
        if (want !== null && want !== valueRef.current) applyRef.current(want)
      }),
    [field]
  )
}
