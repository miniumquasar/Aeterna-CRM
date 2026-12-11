import { cloneElement, useId, type ReactElement, type ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { useTooltip } from '../../lib/design/tooltip'

/**
 * A short hint on hover and on keyboard focus; Escape hides it. The pointer
 * can move from the element onto the hint and stay there without it closing
 * (WCAG 1.4.13, GAP-UI-10): the hint takes the pointer, its gap from the
 * element is padding of the hint's own box, so there is no gap to cross, and
 * leaving waits a moment (LEAVE_MS) so a pointer that re-enters keeps it open.
 * The hint describes the element it wraps (aria-describedby) unless
 * `describe` is false — use that when the hint repeats the element's
 * accessible name. The open state, its timer and Escape live in useTooltip
 * (lib/design/tooltip.ts).
 *
 * On a Mac (P9.74i, M-160) the hint places itself: the wrapper is its anchor
 * (anchor-name, scoped to the wrapper so a hint inside another hint's element
 * finds its own), and the hint is a popover="hint" in the top layer, put on
 * `side` by position-area and flipped to the opposite side when the window
 * has no room there (position-try-fallbacks). Its gap is padding on both
 * sides of its axis, so it stays between the element and the hint whichever
 * side it lands on. Everywhere else the hint is drawn exactly as before.
 *
 * @prop content   The hint.
 * @prop children  One element that can take focus (a button); hover and focus inside it show the hint.
 * @prop side      'top' | 'bottom' (default) | 'left' | 'right'.
 * @prop delayMs   Wait before showing on hover (default 350 ms; focus shows at once).
 * @prop describe  Default true.
 * @prop disabled  Never show.
 * @prop className Classes for the wrapper (e.g. 'flex-1' to let the element inside stretch).
 */
export interface TooltipProps {
  content: ReactNode
  children: ReactElement<Record<string, unknown>>
  side?: 'top' | 'bottom' | 'left' | 'right'
  delayMs?: number
  describe?: boolean
  disabled?: boolean
  className?: string
}

// The 8 px between the element and the hint is padding, not margin, so the
// pointer stays inside the wrapper all the way from the element to the hint.
const SIDE: Record<NonNullable<TooltipProps['side']>, string> = {
  top: 'bottom-full left-1/2 pb-2 -translate-x-1/2',
  bottom: 'top-full left-1/2 pt-2 -translate-x-1/2',
  left: 'right-full top-1/2 pr-2 -translate-y-1/2',
  right: 'left-full top-1/2 pl-2 -translate-y-1/2'
}

/** On a Mac: the wrapper is the anchor, by a name only its own hint can see (anchor-scope). */
const ANCHOR = '[anchor-name:--tooltip] [anchor-scope:--tooltip]'
/** On a Mac: the popover's own box made plain (the browser gives it a border, padding, a fill and centring), tied to its anchor. */
const ANCHORED = 'inset-auto m-0 w-max overflow-visible border-0 bg-transparent p-0 text-inherit [position-anchor:--tooltip] animate-fade-in'
/** On a Mac: the side, the flip to the opposite one when there is no room, and the gap on both ends of that axis. */
const ANCHORED_SIDE: Record<NonNullable<TooltipProps['side']>, string> = {
  top: '[position-area:top] [position-try-fallbacks:flip-block] py-2',
  bottom: '[position-area:bottom] [position-try-fallbacks:flip-block] py-2',
  left: '[position-area:left] [position-try-fallbacks:flip-inline] px-2',
  right: '[position-area:right] [position-try-fallbacks:flip-inline] px-2'
}

export function Tooltip({ content, children, side = 'bottom', delayMs = 350, describe = true, disabled = false, className }: TooltipProps): JSX.Element {
  const id = useId()
  const { open, show, hide, leave, clear, anchored, hintRef } = useTooltip(delayMs)

  if (disabled) return children
  const child = describe
    ? cloneElement(children, {
        'aria-describedby': open ? [children.props['aria-describedby'], id].filter(Boolean).join(' ') : children.props['aria-describedby']
      })
    : children
  const bubble = <span className="glass-raised block max-w-xs rounded-[10px] px-2.5 py-1.5 text-xs font-medium leading-4 text-fg">{content}</span>
  if (anchored) {
    return (
      <span className={cx('relative inline-flex', ANCHOR, className)} onMouseEnter={() => (open ? clear() : show(false))} onMouseLeave={leave} onFocus={() => show(true)} onBlur={hide}>
        {child}
        {open && (
          <span ref={hintRef} id={id} role="tooltip" className={cx(ANCHORED, ANCHORED_SIDE[side])}>
            {bubble}
          </span>
        )}
      </span>
    )
  }
  return (
    <span className={cx('relative inline-flex', className)} onMouseEnter={() => (open ? clear() : show(false))} onMouseLeave={leave} onFocus={() => show(true)} onBlur={hide}>
      {child}
      {open && (
        <span id={id} role="tooltip" className={cx('absolute z-[80] block w-max animate-fade-in', SIDE[side])}>
          {bubble}
        </span>
      )}
    </span>
  )
}
