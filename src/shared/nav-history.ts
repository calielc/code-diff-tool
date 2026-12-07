// The places the reviewer went to, as a browser keeps them, so the back and forward buttons of the mouse can walk through them.

/** One place. A field is null while the place does not know it yet. */
export interface Place {
  screen: 'home' | 'review'
  /** The review that is open. Null on Home. */
  slug: string | null
  /** The open tab of Home. */
  homeTab: string | null
  /** The open tab of the review. */
  reviewTab: string | null
  /** The open file of the review. */
  file: string | null
}

export type PlaceField = Exclude<keyof Place, 'screen' | 'slug'>

const same = (a: Place, b: Place): boolean =>
  a.screen === b.screen && a.slug === b.slug && a.homeTab === b.homeTab && a.reviewTab === b.reviewTab && a.file === b.file

export class NavHistory {
  private entries: Place[]
  private index = 0
  private listeners = new Set<(place: Place) => void>()

  constructor(first: Place) {
    this.entries = [first]
  }

  get current(): Place {
    return this.entries[this.index]
  }

  get canBack(): boolean {
    return this.index > 0
  }

  get canForward(): boolean {
    return this.index < this.entries.length - 1
  }

  /** A new screen. It makes a new place and drops the places that were ahead, as a click on a link does in a browser. The same place twice makes one. */
  go(place: Place): void {
    if (same(place, this.current)) return
    this.entries = [...this.entries.slice(0, this.index + 1), place]
    this.index = this.entries.length - 1
  }

  /** A part of the place was shown or changed. A part that the place does not know yet is filled in, and a part that changed makes a new place. */
  note(field: PlaceField, value: string | null): void {
    if (value === null || this.current[field] === value) return
    if (this.current[field] === null) {
      this.current[field] = value
      return
    }
    this.go({ ...this.current, [field]: value })
  }

  back(): boolean {
    return this.move(-1)
  }

  forward(): boolean {
    return this.move(1)
  }

  /** The listeners hear a place that the buttons walked to, so the screens can show it. */
  subscribe(listener: (place: Place) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private move(step: number): boolean {
    const next = this.index + step
    if (next < 0 || next >= this.entries.length) return false
    this.index = next
    for (const l of this.listeners) l(this.current)
    return true
  }
}
