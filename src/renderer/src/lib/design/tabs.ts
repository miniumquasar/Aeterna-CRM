/**
 * The tab strip's scrolling and keys (docs/03_UI_Spec.md §7.1: a
 * design-system primitive's ephemeral state and effects live in its hook
 * under lib/design/, and the primitive calls it as its own container).
 * `components/ui/Tabs.tsx` draws the strip from what useTabs returns.
 *
 * When the tabs don't fit, the strip scrolls sideways: the chosen tab is
 * kept in view, clear of a cut-off end's fade, on a resize and when a tab is
 * chosen (not on a scroll, so the arrows can still show the other tabs); the
 * chevrons scroll it; ← → Home End move between the enabled tabs.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react'
import type { TabItem } from '../../components/ui/Tabs'

/** How far a cut-off end's fade reaches into the strip: 4.5rem. */
const STRIP_FADE_PX = 72

/**
 * @prop tabs      The tabs.
 * @prop value     The chosen tab's id.
 * @prop onChange  Called with a tab's id.
 */
export interface TabsOptions {
  tabs: readonly TabItem[]
  value: string
  onChange: (id: string) => void
}

export interface TabsParts {
  /** The tab buttons, by index (each button's ref callback sets its own). */
  refs: MutableRefObject<Array<HTMLButtonElement | null>>
  /** The strip (the element with role="tablist"). */
  strip: RefObject<HTMLDivElement>
  /** The chosen tab's index (0 when no tab matches `value`). */
  current: number
  /** Which ends of the strip are cut off. */
  edges: { start: boolean; end: boolean }
  /** Scrolls the strip towards its start (-1) or end (1), for the chevrons. */
  scrollStrip: (direction: -1 | 1) => void
  /** ← → Home End on the tab at index `from`. */
  onKey: (event: KeyboardEvent<HTMLButtonElement>, from: number) => void
}

export function useTabs({ tabs, value, onChange }: TabsOptions): TabsParts {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const enabled = tabs.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0)
  const current = Math.max(0, tabs.findIndex((t) => t.id === value))
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })

  // The chosen tab, for the resize observer below, which is set up once.
  const chosen = useRef(current)
  useEffect(() => {
    chosen.current = current
  }, [current])

  // Keep the chosen tab in view, clear of a cut-off end's fade, scrolling only the strip (never the page).
  const keepChosenInView = useCallback((): void => {
    const el = strip.current
    const tab = refs.current[chosen.current]
    if (!el || !tab) return
    const s = el.getBoundingClientRect()
    const t = tab.getBoundingClientRect()
    if (t.left < s.left + STRIP_FADE_PX && el.scrollLeft > 0) el.scrollLeft -= s.left + STRIP_FADE_PX - t.left
    else if (t.right > s.right - STRIP_FADE_PX && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) el.scrollLeft += t.right - (s.right - STRIP_FADE_PX)
  }, [])

  // Which ends are cut off, as the strip is resized or scrolled. A resize (a narrower window, say) also keeps
  // the chosen tab in view; a scroll doesn't, so the arrows can still show the other tabs.
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const measure = (): void => {
      const start = el.scrollLeft > 1
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setEdges((e) => (e.start === start && e.end === end ? e : { start, end }))
    }
    const resized = (): void => {
      keepChosenInView()
      measure()
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resized)
    observer?.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [keepChosenInView])

  // And when a tab is chosen.
  useEffect(() => {
    keepChosenInView()
  }, [current, keepChosenInView])

  const scrollStrip = (direction: -1 | 1): void => {
    const el = strip.current
    if (!el) return
    const behavior = document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth'
    el.scrollBy({ left: direction * Math.max(120, el.clientWidth * 0.7), behavior })
  }

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, from: number): void => {
    let next: number | undefined
    const at = enabled.indexOf(from)
    if (event.key === 'ArrowRight') next = enabled[(at + 1) % enabled.length]
    else if (event.key === 'ArrowLeft') next = enabled[(at - 1 + enabled.length) % enabled.length]
    else if (event.key === 'Home') next = enabled[0]
    else if (event.key === 'End') next = enabled[enabled.length - 1]
    if (next === undefined) return
    event.preventDefault()
    onChange(tabs[next].id)
    refs.current[next]?.focus()
  }

  return { refs, strip, current, edges, scrollStrip, onKey }
}
