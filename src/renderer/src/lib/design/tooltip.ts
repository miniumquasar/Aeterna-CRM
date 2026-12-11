/**
 * The tooltip's open state and timer (docs/03_UI_Spec.md §7.1: a
 * design-system primitive's ephemeral state and effects live in its hook
 * under lib/design/, and the primitive calls it as its own container).
 * `components/ui/Tooltip.tsx` draws the hint from what useTooltip returns.
 *
 * Focus shows the hint at once and hover after `delayMs`; blur hides it;
 * leaving waits LEAVE_MS so a pointer that comes back (onto the hint, say)
 * keeps it open; Escape closes it while it is open (WCAG 1.4.13, GAP-UI-10).
 *
 * On a Mac (P9.74i, M-160) the hint is placed by the browser instead of by
 * fixed classes: `anchored` says so (read from the page's platform at each
 * draw), Tooltip draws the anchored classes, and `hintRef` on the hint makes
 * it popover="hint" and shows it, in the top layer, where no panel's overflow
 * or blur can clip it and CSS anchor positioning flips it to the side with
 * room. The attribute is set on the element because React 18.3.1 and
 * @types/react 18.3.31 know no popover attribute. A hint the browser closes
 * itself (another hint opening, a click elsewhere, Escape) closes here too.
 * Off a Mac none of this runs: `anchored` is false, Tooltip attaches no ref,
 * and the hint is drawn and placed by its classes as before.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { isMac } from '../platform'

/** How long the hint waits after the pointer leaves before it closes. */
const LEAVE_MS = 120

export interface TooltipParts {
  /** Whether the hint shows. */
  open: boolean
  /** Shows it at once (`now`, for focus) or after `delayMs` (hover). */
  show: (now: boolean) => void
  /** Hides it at once (blur). */
  hide: () => void
  /** Hides it after LEAVE_MS, unless the pointer comes back first. */
  leave: () => void
  /** Clears the waiting timer (the pointer re-entering while it is open). */
  clear: () => void
  /** On a Mac: the hint is placed by CSS anchor positioning in the top layer (P9.74i); false everywhere else. */
  anchored: boolean
  /** For the hint's element on a Mac only, which it makes a shown popover="hint". */
  hintRef: RefObject<HTMLSpanElement>
}

/**
 * Makes the hint a popover="hint" and shows it, only where the browser can show one: a popover that is never shown stays
 * hidden, so without the API (jsdom) the hint stays an ordinary element, drawn in place. One already showing stays.
 */
function showHint(el: HTMLElement): void {
  if (typeof el.showPopover !== 'function') return
  el.setAttribute('popover', 'hint')
  try {
    el.showPopover()
  } catch {
    // Already showing, or no longer in the page: nothing to do.
  }
}

/** @param delayMs  Wait before showing on hover. */
export function useTooltip(delayMs: number): TooltipParts {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hintRef = useRef<HTMLSpanElement>(null)
  // Asked at each draw, never at module scope: main.tsx sets the platform after the imports have run.
  const anchored = isMac()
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
  // Before the first paint, so the hint never shows unplaced: a popover="hint", shown, and closed here when the browser closes it.
  useLayoutEffect(() => {
    const el = hintRef.current
    if (!open || !anchored || !el) return
    const onToggle = (e: Event): void => {
      if ((e as ToggleEvent).newState !== 'closed') return
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      setOpen(false)
    }
    el.addEventListener('toggle', onToggle)
    showHint(el)
    return () => el.removeEventListener('toggle', onToggle)
  }, [open, anchored])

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

  return { open, show, hide, leave, clear, anchored, hintRef }
}
