import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useMotionLevel } from '@renderer/lib/motion'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** How many dialogs are open: the app behind stays inert until the last one closes (a question asked from inside a dialog, say). */
let openDialogs = 0

/**
 * A modal dialog: the page behind is dimmed and can't be reached — it is made
 * inert, so neither the keyboard nor a screen reader gets to it — Tab stays
 * inside, Escape closes (when `onClose` is given), and focus goes back where
 * it was when the dialog closes. The first field (or `initialFocus`) gets
 * focus when it opens. It is drawn outside the app's own tree, over everything.
 */
export function Modal({
  open,
  onClose,
  labelledBy,
  describedBy,
  role = 'dialog',
  initialFocus,
  width = 'max-w-md',
  padded = true,
  className = '',
  children
}: {
  open: boolean
  /** Escape and the backdrop close it; leave out for a dialog that needs an answer. */
  onClose?: () => void
  labelledBy: string
  describedBy?: string
  role?: 'dialog' | 'alertdialog'
  /** CSS selector inside the dialog to focus first. */
  initialFocus?: string
  width?: string
  /** False for a dialog that lays out its own header, body and footer. */
  padded?: boolean
  /** Extra classes for the panel (a height limit and a column layout, say). */
  className?: string
  children: ReactNode
}): JSX.Element {
  const motionLevel = useMotionLevel()
  const panel = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    const app = document.getElementById('root')
    openDialogs += 1
    if (app) app.inert = true
    returnFocus.current = document.activeElement as HTMLElement | null
    const first = requestAnimationFrame(() => {
      const root = panel.current
      if (!root) return
      const target = (initialFocus ? root.querySelector<HTMLElement>(initialFocus) : null) ?? root.querySelector<HTMLElement>(FOCUSABLE) ?? root
      target.focus()
    })
    return () => {
      cancelAnimationFrame(first)
      openDialogs = Math.max(0, openDialogs - 1)
      if (app && openDialogs === 0) app.inert = false
      returnFocus.current?.focus?.()
    }
  }, [open, initialFocus])

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && onClose) {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !panel.current) return
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (items.length === 0) {
      e.preventDefault()
      return
    }
    const firstItem = items[0]
    const lastItem = items[items.length - 1]
    if (e.shiftKey && document.activeElement === firstItem) {
      e.preventDefault()
      lastItem.focus()
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault()
      firstItem.focus()
    }
  }

  const animate = motionLevel !== 'none'
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[70] flex items-center justify-center px-6"
          initial={animate ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={animate ? { opacity: 0 } : undefined}
          transition={{ duration: 0.15 }}
        >
          <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <motion.div
            ref={panel}
            role={role}
            aria-modal="true"
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            tabIndex={-1}
            onKeyDown={onKey}
            className={`relative w-full ${width} rounded-2xl border border-white/10 bg-[#0d0a12]/95 ${padded ? 'p-6' : ''} shadow-2xl focus:outline-none ${className}`}
            initial={animate ? { y: 8, scale: 0.98 } : false}
            animate={{ y: 0, scale: 1 }}
            transition={{ duration: 0.18 }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}
