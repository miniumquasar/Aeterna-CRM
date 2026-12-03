/**
 * The dialog primitive's layer, focus and keys (docs/03_UI_Spec.md §7.1:
 * a design-system primitive's ephemeral state and effects live in its hook
 * under lib/design/, and the primitive calls it as its own container).
 * `components/ui/Dialog.tsx` draws the portal from what useDialog returns.
 *
 * While a dialog is open:
 *  - it has its own layer at the end of <body>;
 *  - everything else is inert, so Tab stays inside, and focus wraps from
 *    last to first;
 *  - Escape and a mouse-down on the backdrop close it (each can be turned off);
 *  - focus goes to `initialFocus`, else an element marked data-autofocus,
 *    else the first control (the close button only if there is nothing else),
 *    else the panel, and returns where it was when the dialog closes; while
 *    the app is read-only, a read-only note that heads the dialog keeps that
 *    first focus from a marked field below it (P4.12aa);
 *  - a control marked data-autofocus that arrives later (a next step, or the
 *    content once it has loaded) takes focus when it arrives, as React's
 *    autoFocus did before the accessibility lint refused it (P4.12a).
 * Dialogs stack safely: only the top one responds to Escape and holds focus.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { MARKED, focusElement, focusableWithin } from '../focus'

const stack: string[] = []
const layers = new Map<string, HTMLElement>()

/** Marks everything but the top dialog's layer inert. Elements with data-inert-exempt (the toasts) are left alone. */
function syncInert(): void {
  const top = stack[stack.length - 1]
  const topLayer = top ? layers.get(top) : undefined
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el.hasAttribute('data-inert-exempt')) continue
    const shouldBeInert = topLayer !== undefined && el !== topLayer
    if (shouldBeInert && !el.hasAttribute('inert')) {
      el.setAttribute('inert', '')
      el.dataset.dialogInert = 'true'
    } else if (!shouldBeInert && el.dataset.dialogInert) {
      el.removeAttribute('inert')
      delete el.dataset.dialogInert
    }
  }
}

/** True while any dialog is open (the shell's own shortcuts stand aside). */
export function dialogOpen(): boolean {
  return stack.length > 0
}

/**
 * @prop onClose          Called for Escape or a backdrop mouse-down; the latest one is always used.
 * @prop initialFocus     A ref, or a CSS selector inside the dialog, for the first focus.
 * @prop closeOnBackdrop  Whether a mouse-down on the backdrop closes it.
 * @prop closeOnEscape    Whether Escape closes it (top dialog only).
 */
export interface DialogOptions {
  onClose: () => void
  initialFocus?: RefObject<HTMLElement | null> | string
  closeOnBackdrop: boolean
  closeOnEscape: boolean
}

export interface DialogParts {
  /** The dialog's own layer at the end of <body>, which the portal renders into. */
  layer: HTMLDivElement
  /** The panel's ref (the element with the dialog's role). */
  panel: RefObject<HTMLDivElement>
  /** The backdrop's mouse-down handler. */
  onBackdrop: (event: MouseEvent<HTMLDivElement>) => void
}

/** An open dialog's layer, stack place, first focus, Escape and Tab wrapping, and backdrop close. */
export function useDialog({ onClose, initialFocus, closeOnBackdrop, closeOnEscape }: DialogOptions): DialogParts {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [layer] = useState(() => {
    const el = document.createElement('div')
    el.dataset.dialogLayer = id
    return el
  })
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })

  // Join the stack, make the rest inert, and give focus back afterwards.
  useLayoutEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    document.body.appendChild(layer)
    stack.push(id)
    layers.set(id, layer)
    syncInert()
    return () => {
      const at = stack.indexOf(id)
      if (at >= 0) stack.splice(at, 1)
      layers.delete(id)
      layer.remove()
      syncInert()
      if (returnTo && returnTo.isConnected) focusElement(returnTo)
    }
  }, [id, layer])

  // First focus, then any marked control that arrives while this is the top dialog.
  useEffect(() => {
    const root = panel.current
    if (!root) return
    let target: HTMLElement | null = null
    if (typeof initialFocus === 'string') target = root.querySelector<HTMLElement>(initialFocus)
    else if (initialFocus?.current) target = initialFocus.current
    const focusable = focusableWithin(root)
    // The dialog's own close button is a last resort: the first field or action is more useful.
    const first = focusable.find((el) => !el.hasAttribute('data-dialog-close'))
    // A read-only note (components/licence/ReadOnlyNote) heading the dialog keeps the first focus: the form can't be saved,
    // and the note says why. A field marked below it got none before P4.12 either, as autoFocus lost to the first control.
    const marked = first?.closest('[data-read-only-note]') ? null : root.querySelector<HTMLElement>(MARKED)
    target ??= marked ?? first ?? focusable[0] ?? root
    focusElement(target)
    const arrivals = new MutationObserver((records) => {
      if (stack[stack.length - 1] !== id) return
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLElement)) continue
          const marked = node.matches(MARKED) ? node : node.querySelector<HTMLElement>(MARKED)
          if (marked) {
            focusElement(marked)
            return
          }
        }
      }
    })
    arrivals.observe(root, { childList: true, subtree: true })
    return () => arrivals.disconnect()
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Escape (top dialog only) and Tab wrapping.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (stack[stack.length - 1] !== id) return
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault()
        event.stopPropagation()
        latestClose.current()
        return
      }
      if (event.key !== 'Tab' || !panel.current) return
      const items = focusableWithin(panel.current)
      if (items.length === 0) {
        event.preventDefault()
        focusElement(panel.current)
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || !panel.current.contains(active))) {
        event.preventDefault()
        focusElement(last)
      } else if (!event.shiftKey && (active === last || !panel.current.contains(active))) {
        event.preventDefault()
        focusElement(first)
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [id, closeOnEscape])

  const onBackdrop = (event: MouseEvent<HTMLDivElement>): void => {
    if (closeOnBackdrop && event.target === event.currentTarget) latestClose.current()
  }

  return { layer, panel, onBackdrop }
}
