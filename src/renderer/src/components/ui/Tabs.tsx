import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'

export interface TabItem {
  id: string
  label: string
  icon?: LucideIcon
  /** A count or status beside the label. */
  badge?: ReactNode
  disabled?: boolean
}

/**
 * Tabs (role="tablist"): ← → Home End move between tabs and show them.
 * `children` is the chosen tab's panel. When the tabs don't fit, the strip
 * scrolls sideways: the chosen tab is kept in view, the cut-off end fades,
 * and a chevron at that end scrolls it (for a mouse with no sideways wheel).
 *
 * @prop tabs      The tabs.
 * @prop value     The chosen tab's id.
 * @prop onChange  Called with a tab's id.
 * @prop label     The tab list's name for screen readers ('Client file').
 * @prop variant   'line' (default, under a header) or 'pill' (inside a card).
 * @prop idBase    Prefix for the tab and panel ids, when they must be stable.
 */
export interface TabsProps {
  tabs: readonly TabItem[]
  value: string
  onChange: (id: string) => void
  label: string
  variant?: 'line' | 'pill'
  idBase?: string
  className?: string
  panelClassName?: string
  children?: ReactNode
}

/** How far a cut-off end's fade reaches into the strip: 4.5rem. */
const STRIP_FADE_PX = 72

/**
 * The strip's mask at its cut-off ends. The arrow over an end is a 28px translucent button, 4px in from the
 * line strip's edge, so the strip is clear under it (to 2.25rem) and fades in beyond it (by 4.5rem): no
 * letters show through the button, and the end still reads as cut off.
 */
export function stripMask(edges: { start: boolean; end: boolean }): CSSProperties | undefined {
  if (!edges.start && !edges.end) return undefined
  const start = edges.start ? 'transparent, transparent 2.25rem, #000 4.5rem' : '#000'
  const end = edges.end ? '#000 calc(100% - 4.5rem), transparent calc(100% - 2.25rem), transparent' : '#000'
  return { maskImage: `linear-gradient(to right, ${start}, ${end})` }
}

export function Tabs({ tabs, value, onChange, label, variant = 'line', idBase, className, panelClassName, children }: TabsProps): JSX.Element {
  const auto = useId()
  const base = idBase ?? `tabs-${auto}`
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
  // Fade whichever end is cut off.
  const mask = stripMask(edges)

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

  return (
    <div className={className}>
      {/* The line variant's hairline is drawn here, not on the strip: the strip keeps room on every side for the 2px focus ring and its 2px gap (5px below, where a tab hangs 1px onto the hairline; the pill track's 4px padding does the same), which it would otherwise clip (it scrolls), and its negative margins keep the tabs where they were. */}
      <div className={cx('relative', variant === 'pill' ? 'inline-flex max-w-full' : 'hairline border-b')}>
        <div
          ref={strip}
          role="tablist"
          aria-label={label}
          style={mask}
          className={cx('scroll-strip flex gap-1', variant === 'line' ? '-m-1 -mb-[5px] p-1 pb-[5px]' : 'glass-sunken inline-flex rounded-xl p-1')}
        >
          {tabs.map((t, i) => {
            const selected = i === current
            const Icon = t.icon
            return (
              <button
                key={t.id}
                ref={(el) => {
                  refs.current[i] = el
                }}
                id={`${base}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`${base}-panel`}
                tabIndex={selected ? 0 : -1}
                disabled={t.disabled}
                onClick={() => onChange(t.id)}
                onKeyDown={(e) => onKey(e, i)}
                className={cx(
                  'inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-[13px] font-medium transition-colors duration-150',
                  // Both strips keep 4px of room on every side (the pill track's padding), so a 2px ring with its 2px gap is never clipped.
                  'focus-visible:outline-offset-2',
                  'disabled:cursor-not-allowed disabled:opacity-40',
                  variant === 'line'
                    ? cx('-mb-px rounded-t-lg border-b-2 px-3 py-2.5', selected ? 'border-accent-text text-fg' : 'border-transparent text-fg-muted hover:border-line/25 hover:text-fg')
                    : cx('rounded-[9px] px-3 py-1.5', selected ? 'segment-on' : 'text-fg-muted hover:bg-fg/[0.05] hover:text-fg')
                )}
              >
                {Icon && <Icon size={15} aria-hidden strokeWidth={1.9} className={selected ? 'text-accent-text' : undefined} />}
                {t.label}
                {t.badge !== undefined && <span className="tabular rounded-full bg-fg/[0.07] px-1.5 text-[11px] leading-[18px] text-fg-muted">{t.badge}</span>}
              </button>
            )
          })}
        </div>
        {(['start', 'end'] as const).map((end) =>
          edges[end] ? (
            <button
              key={end}
              type="button"
              tabIndex={-1}
              aria-label={end === 'start' ? 'Show earlier tabs' : 'Show more tabs'}
              onClick={() => scrollStrip(end === 'start' ? -1 : 1)}
              className={cx(
                'glass-raised absolute top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-fg-muted transition-colors hover:text-fg',
                end === 'start' ? 'left-0' : 'right-0'
              )}
            >
              {end === 'start' ? <ChevronLeft size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
            </button>
          ) : null
        )}
      </div>
      {/* The panel takes focus (Tab from the chosen tab), so it shows the app's focus ring (2px with its 2px gap, from :focus-visible), rounded like the cards it holds; it must never hide it (GAP-UI-08). */}
      <div
        id={`${base}-panel`}
        role="tabpanel"
        aria-labelledby={`${base}-tab-${tabs[current]?.id ?? ''}`}
        tabIndex={0}
        className={cx('rounded-lg focus-visible:outline-offset-2', panelClassName ?? 'pt-5')}
      >
        {children}
      </div>
    </div>
  )
}
