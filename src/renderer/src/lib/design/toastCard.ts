/**
 * A toast card's pause and timer (docs/03_UI_Spec.md §7.1: a design-system
 * primitive's ephemeral state and effects live in its hook under
 * lib/design/, and the primitive calls it as its own container).
 * `components/ui/Toast.tsx`'s ToastCard draws the card and hands it the
 * pause and resume handlers useToastCard returns.
 *
 * A card goes after its `durationMs`, else 9 seconds for an error and 5 for
 * the rest; 0 keeps it until dismissed. The timer stops while the card is
 * hovered or focused and starts again, from the top, when it is left.
 */
import { useEffect, useState } from 'react'
import type { ToastItem } from '../../stores/toast'

export interface ToastCardParts {
  /** Stops the timer (the pointer is over the card, or focus is in it). */
  pause: () => void
  /** Starts the timer again (the pointer or focus has left). */
  resume: () => void
}

/**
 * @param item       The toast the card shows.
 * @param onDismiss  Takes the toast away; called with its id when the timer runs out.
 */
export function useToastCard(item: ToastItem, onDismiss: (id: number) => void): ToastCardParts {
  const [paused, setPaused] = useState(false)
  const duration = item.durationMs ?? (item.tone === 'error' ? 9000 : 5000)
  useEffect(() => {
    if (paused || duration === 0) return
    const t = setTimeout(() => onDismiss(item.id), duration)
    return () => clearTimeout(t)
  }, [paused, duration, item.id, onDismiss])

  return { pause: () => setPaused(true), resume: () => setPaused(false) }
}
