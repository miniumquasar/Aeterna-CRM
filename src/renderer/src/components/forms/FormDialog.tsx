import { useId, type ReactNode } from 'react'
import { Modal } from '@renderer/components/ui/Modal'

export const primaryButton =
  'rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'
export const quietButton =
  'rounded-xl border border-white/15 px-4 py-2 text-sm text-white/70 hover:bg-white/[0.06] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'

/**
 * A dialog holding one form: a title, the fields, what went wrong (if
 * anything), and Cancel and the save button. `actions` sit on the left of the
 * footer — "Delete", "Mark paid" — for changes that aren't the main save.
 * Escape and Cancel close it, except while it is saving.
 */
export function FormDialog({
  open,
  title,
  description,
  onClose,
  onSubmit,
  submitLabel,
  busy = false,
  error,
  width = 'max-w-lg',
  actions,
  testid,
  children
}: {
  open: boolean
  title: string
  description?: ReactNode
  onClose: () => void
  onSubmit: () => void | Promise<void>
  submitLabel: string
  busy?: boolean
  error?: string | null
  width?: string
  actions?: ReactNode
  testid?: string
  children: ReactNode
}): JSX.Element {
  const id = useId()
  return (
    <Modal open={open} onClose={busy ? undefined : onClose} labelledBy={`${id}-title`} describedBy={description ? `${id}-description` : undefined} width={width}>
      <h2 id={`${id}-title`} className="text-lg font-light text-white/95">
        {title}
      </h2>
      {description && (
        <div id={`${id}-description`} className="mt-1 text-sm text-white/55">
          {description}
        </div>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) void onSubmit()
        }}
        className="mt-4 space-y-4"
        data-testid={testid}
      >
        <div className="-mr-2 max-h-[62vh] space-y-4 overflow-y-auto pr-2">{children}</div>
        {error && (
          <p role="alert" className="whitespace-pre-line rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">{actions}</div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={quietButton} disabled={busy}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={primaryButton} data-testid={testid ? `${testid}-save` : undefined}>
              {busy ? 'Saving…' : submitLabel}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
