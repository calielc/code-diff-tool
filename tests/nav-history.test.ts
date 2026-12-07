import { describe, expect, it } from 'vitest'
import { NavHistory, type Place } from '../src/shared/nav-history'

const home: Place = { screen: 'home', slug: null, homeTab: null, reviewTab: null, file: null }
const review = (slug: string): Place => ({ screen: 'review', slug, homeTab: 'reviews', reviewTab: null, file: null })

describe('NavHistory', () => {
  it('walks back and forward through the places', () => {
    const h = new NavHistory(home)
    h.go(review('a'))
    h.go(home)
    expect(h.canBack).toBe(true)
    expect(h.canForward).toBe(false)
    expect(h.back()).toBe(true)
    expect(h.current.slug).toBe('a')
    expect(h.back()).toBe(true)
    expect(h.current.screen).toBe('home')
    expect(h.back()).toBe(false)
    expect(h.forward()).toBe(true)
    expect(h.current.slug).toBe('a')
  })

  it('drops the places ahead when the reviewer goes somewhere new', () => {
    const h = new NavHistory(home)
    h.go(review('a'))
    h.back()
    h.go(review('b'))
    expect(h.canForward).toBe(false)
    h.back()
    h.forward()
    expect(h.current.slug).toBe('b')
  })

  it('fills in a part that the place does not know yet, and makes a new place for a part that changed', () => {
    const h = new NavHistory(review('a'))
    h.note('reviewTab', 'mrs')
    h.note('file', 'f1')
    expect(h.canBack).toBe(false)
    h.note('file', 'f1')
    expect(h.canBack).toBe(false)
    h.note('file', 'f2')
    expect(h.canBack).toBe(true)
    h.back()
    expect(h.current.file).toBe('f1')
    expect(h.current.reviewTab).toBe('mrs')
  })

  it('tells the listeners the place that it walked to, and nothing when there is nowhere to go', () => {
    const h = new NavHistory(home)
    const seen: Place[] = []
    const off = h.subscribe((p) => seen.push(p))
    h.go(review('a'))
    expect(h.back()).toBe(true)
    expect(h.back()).toBe(false)
    expect(seen).toHaveLength(1)
    off()
    h.forward()
    expect(seen).toHaveLength(1)
  })

  it('ignores a null value and the same place twice', () => {
    const h = new NavHistory(home)
    h.note('file', null)
    h.go(home)
    expect(h.canBack).toBe(false)
  })
})
