import { useId, type CSSProperties, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'
import { useTabs } from '../../lib/design/tabs'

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
 * The scrolling and keys live in useTabs (lib/design/tabs.ts).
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
  const { refs, strip, current, edges, scrollStrip, onKey } = useTabs({ tabs, value, onChange })
  // Fade whichever end is cut off.
  const mask = stripMask(edges)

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
