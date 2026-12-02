/**
 * The tooltip's open state and timer (docs/03_UI_Spec.md §7.1: a
 * design-system primitive's ephemeral state and effects live in its hook
 * under lib/design/, and the primitive calls it as its own container).
 * `components/ui/Tooltip.tsx` draws the hint from what useTooltip returns.
 *
 * Focus shows the hint at once and hover after `delayMs`; blur hides it;
 * leaving waits LEAVE_MS so a pointer that comes back (onto the hint, say)
 * keeps it open; Escape closes it while it is open (WCAG 1.4.13, GAP-UI-10).
 */
import { useEffect, useRef, useState } from 'react'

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
}

/** @param delayMs  Wait before showing on hover. */
export function useTooltip(delayMs: number): TooltipParts {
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

  return { open, show, hide, leave, clear }
}
