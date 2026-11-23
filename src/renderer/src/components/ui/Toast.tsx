/**
 * Short messages that come and go, at the bottom right:
 *
 *   toast.success('Client saved')
 *   toast.error('The backup couldn’t be made', { description: err.message })
 *
 * Errors stay until dismissed or for longer; others go after 5 seconds
 * (paused while hovered or focused). <Toaster /> is mounted once, in App,
 * as a live region, so screen readers hear each message. The toasts come
 * from stores/toast.ts; ToastStack draws them from props.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'
import { toast, useToasts, type ToastItem, type ToastTone } from '../../stores/toast'

// The store and the `toast` API live in stores/toast.ts (P3.50); re-exported
// so existing `import { toast } from '…/ui'` calls keep working.
export { toast, type ToastOptions, type ToastTone } from '../../stores/toast'

const ICON: Record<ToastTone, LucideIcon> = { success: CircleCheck, info: Info, warning: TriangleAlert, error: CircleAlert }
const ICON_TONE: Record<ToastTone, string> = { success: 'bg-success-soft text-success', info: 'bg-info-soft text-info', warning: 'bg-warning-soft text-warning', error: 'bg-danger-soft text-danger' }

function ToastCard({ item, onDismiss: remove }: { item: ToastItem; onDismiss: (id: number) => void }): JSX.Element {
  const [paused, setPaused] = useState(false)
  const duration = item.durationMs ?? (item.tone === 'error' ? 9000 : 5000)
  useEffect(() => {
    if (paused || duration === 0) return
    const t = setTimeout(() => remove(item.id), duration)
    return () => clearTimeout(t)
  }, [paused, duration, item.id, remove])
  const Icon = ICON[item.tone]
  return (
    <li
      className="glass-raised pointer-events-auto flex w-[23rem] max-w-[calc(100vw-2rem)] animate-toast-in items-start gap-3 rounded-2xl p-3"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]', ICON_TONE[item.tone])} aria-hidden>
        <Icon size={17} strokeWidth={1.9} />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-sm font-medium leading-5 text-fg">{item.message}</p>
        {item.description && <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">{item.description}</p>}
        {item.action && (
          <button
            type="button"
            className="mt-2 rounded-md text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline"
            onClick={() => {
              item.action?.onClick()
              remove(item.id)
            }}
          >
            {item.action.label}
          </button>
        )}
      </div>
      {/* A 24 px target round the 15 px icon (WCAG 2.2, 2.5.8; GAP-UI-09). */}
      <button
        type="button"
        aria-label="Dismiss"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-fg-subtle transition-colors hover:bg-fg/[0.07] hover:text-fg"
        onClick={() => remove(item.id)}
      >
        <X size={15} aria-hidden />
      </button>
    </li>
  )
}

/**
 * Draws the toasts it is given, straight into <body>, outside the app root, so
 * it stays live while a dialog makes the rest inert.
 */
export function ToastStack({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }): JSX.Element {
  const polite = items.filter((t) => t.tone !== 'error')
  const urgent = items.filter((t) => t.tone === 'error')
  return createPortal(
    <div data-inert-exempt className="pointer-events-none fixed bottom-4 right-4 z-[70] flex flex-col items-end gap-2">
      <ol aria-live="assertive" aria-label="Problems" className="flex flex-col items-end gap-2">
        {urgent.map((t) => (
          <ToastCard key={t.id} item={t} onDismiss={onDismiss} />
        ))}
      </ol>
      <ol aria-live="polite" aria-label="Messages" className="flex flex-col items-end gap-2">
        {polite.map((t) => (
          <ToastCard key={t.id} item={t} onDismiss={onDismiss} />
        ))}
      </ol>
    </div>,
    document.body
  )
}

/** Mounted once, in App: the toasts in stores/toast.ts, drawn by ToastStack. */
export function Toaster(): JSX.Element {
  return <ToastStack items={useToasts()} onDismiss={toast.dismiss} />
}
