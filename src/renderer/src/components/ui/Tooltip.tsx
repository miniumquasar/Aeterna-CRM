import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { cx } from '../../lib/cx'

/**
 * A short hint on hover and on keyboard focus; Escape hides it. The pointer
 * can move from the element onto the hint and stay there without it closing
 * (WCAG 1.4.13, GAP-UI-10): the hint takes the pointer, its gap from the
 * element is padding of the hint's own box, so there is no gap to cross, and
 * leaving waits a moment (LEAVE_MS) so a pointer that re-enters keeps it open.
 * The hint describes the element it wraps (aria-describedby) unless
 * `describe` is false — use that when the hint repeats the element's
 * accessible name.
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

/** How long the hint waits after the pointer leaves before it closes. */
const LEAVE_MS = 120

export function Tooltip({ content, children, side = 'bottom', delayMs = 350, describe = true, disabled = false, className }: TooltipProps): JSX.Element {
  const id = useId()
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (disabled) return children
  const show = (now: boolean): void => {
    clear()
    if (now) setOpen(true)
    else timer.current = setTimeout(() => setOpen(true), delayMs)
  }
  const hide = (): void => {
    clear()
    setOpen(false)
  }
  const leave = (): void => {
    clear()
    timer.current = setTimeout(() => setOpen(false), LEAVE_MS)
  }
  const child = describe
    ? cloneElement(children, {
        'aria-describedby': open ? [children.props['aria-describedby'], id].filter(Boolean).join(' ') : children.props['aria-describedby']
      })
    : children
  return (
    <span className={cx('relative inline-flex', className)} onMouseEnter={() => (open ? clear() : show(false))} onMouseLeave={leave} onFocus={() => show(true)} onBlur={hide}>
      {child}
      {open && (
        <span id={id} role="tooltip" className={cx('absolute z-[80] block w-max animate-fade-in', SIDE[side])}>
          <span className="glass-raised block max-w-xs rounded-[10px] px-2.5 py-1.5 text-xs font-medium leading-4 text-fg">{content}</span>
        </span>
      )}
    </span>
  )
}
