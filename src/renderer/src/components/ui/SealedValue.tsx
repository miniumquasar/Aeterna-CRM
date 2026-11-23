import type { ReactNode } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'
import { cx } from '../../lib/cx'
import { GlassButton } from './GlassButton'
import { Reference } from './Reference'
import { Tooltip } from './Tooltip'

/** The dots a sealed value shows until it is asked for. */
export const SEALED_MASK = '•••• •••• ••'

/**
 * A sealed value (an NI number, an ID document number, an authentication
 * code, a vault secret): dots until asked for, with an eye to show or hide it
 * and, when the screen offers it, a copy button. Visual only (D-05, G-08):
 * the screen fetches the value, records the look in the audit log and passes
 * the text back in; this draws what it is given and reads nothing.
 *
 * @prop label     The value's name ('NI number'); it names the buttons.
 * @prop held      False when nothing is held: shows `Not held` and no buttons (default true).
 * @prop masked    What shows while sealed (default the dots).
 * @prop revealed  The value shown, or null while sealed.
 * @prop busy      The value is being fetched: the eye spins and can't be pressed.
 * @prop error     Why the value couldn't be shown, read out as an alert; null or '' shows nothing.
 * @prop onReveal  The eye was pressed while sealed.
 * @prop onHide    The eye was pressed while shown.
 * @prop onCopy    The copy button was pressed; without it there is no copy button.
 * @prop after     Drawn after the value and before the buttons (a note mark).
 * @prop className Extra classes for the row.
 */
export interface SealedValueProps {
  label: string
  held?: boolean
  masked?: string
  revealed: string | null
  busy?: boolean
  error?: string | null
  onReveal: () => void
  onHide: () => void
  onCopy?: () => void
  after?: ReactNode
  className?: string
}

export function SealedValue({ label, held = true, masked = SEALED_MASK, revealed, busy = false, error, onReveal, onHide, onCopy, after, className }: SealedValueProps): JSX.Element {
  const what = label.toLowerCase()
  if (!held) return <span className={cx('text-fg-subtle', className)}>Not held</span>
  const shown = revealed !== null
  return (
    <span className={cx('inline-flex min-w-0 max-w-full flex-col gap-1', className)}>
      <span className="inline-flex min-w-0 items-center gap-1">
        <Reference className="truncate">{shown ? revealed : masked}</Reference>
        {after}
        <Tooltip content={shown ? `Hide the ${what}` : `Show the ${what} (recorded in the audit log)`} describe={false}>
          <GlassButton
            variant="ghost"
            size="sm"
            iconOnly
            icon={shown ? EyeOff : Eye}
            loading={busy}
            aria-label={shown ? `Hide the ${what}` : `Show the ${what}`}
            data-print="hide"
            onClick={(e) => {
              e.stopPropagation()
              if (shown) onHide()
              else onReveal()
            }}
          />
        </Tooltip>
        {onCopy && (
          <Tooltip content={`Copy the ${what}`} describe={false}>
            <GlassButton
              variant="ghost"
              size="sm"
              iconOnly
              icon={Copy}
              aria-label={`Copy the ${what}`}
              data-print="hide"
              onClick={(e) => {
                e.stopPropagation()
                onCopy()
              }}
            />
          </Tooltip>
        )}
      </span>
      {error ? (
        <span role="alert" className="text-xs leading-5 text-danger">
          {error}
        </span>
      ) : null}
    </span>
  )
}
