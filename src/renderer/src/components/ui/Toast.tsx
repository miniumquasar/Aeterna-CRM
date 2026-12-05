/**
 * Short messages that come and go, at the bottom right:
 *
 *   toast.success('Client saved')
 *   toast.error('The backup couldn’t be made', { description: err.message })
 *
 * Errors stay until dismissed or for longer; others go after 5 seconds
 * (paused while hovered or focused). <Toaster /> is mounted once, in App,
 * as a live region, so screen readers hear each message. The toasts come
 * from stores/toast.ts; Toaster (components/layout/Toaster.tsx) reads them
 * and ToastStack draws them from props. A card's pause and timer live in
 * useToastCard (lib/design/toastCard.ts). The toast's types are ToastStack's
 * prop types, so they live here; stores/toast.ts takes them with
 * `import type` and hands them on (P3.170t).
 */
import { createPortal } from 'react-dom'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'
import { useToastCard } from '../../lib/design/toastCard'

export type ToastTone = 'success' | 'info' | 'warning' | 'error'

/**
 * @prop description A second line.
 * @prop durationMs  How long it shows; 0 keeps it until dismissed. Defaults to 5,000 (errors 9,000).
 * @prop action      One button, e.g. { label: 'Undo', onClick }.
 */
export interface ToastOptions {
  description?: string
  durationMs?: number
  action?: { label: string; onClick: () => void }
}

export interface ToastItem extends ToastOptions {
  id: number
  tone: ToastTone
  message: string
}

const ICON: Record<ToastTone, LucideIcon> = { success: CircleCheck, info: Info, warning: TriangleAlert, error: CircleAlert }
const ICON_TONE: Record<ToastTone, string> = { success: 'bg-success-soft text-success', info: 'bg-info-soft text-info', warning: 'bg-warning-soft text-warning', error: 'bg-danger-soft text-danger' }

function ToastCard({ item, onDismiss: remove }: { item: ToastItem; onDismiss: (id: number) => void }): JSX.Element {
  const { pause, resume } = useToastCard(item, remove)
  const Icon = ICON[item.tone]
  return (
    <li
      className="glass-raised pointer-events-auto flex w-[23rem] max-w-[calc(100vw-2rem)] animate-toast-in items-start gap-3 rounded-2xl p-3"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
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
