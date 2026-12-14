/**
 * The dialog primitive under GlassModal, the confirm dialog and the command
 * palette. While open:
 *  - it renders into its own layer at the end of <body>;
 *  - everything else is inert (unclickable, unfocusable, hidden from screen
 *    readers), so Tab stays inside, and focus wraps from last to first;
 *  - Escape and a click on the backdrop close it (each can be turned off);
 *  - focus goes to `initialFocus`, else an element marked data-autofocus,
 *    else the first control (the close button only if there is nothing else),
 *    else the panel, and returns where it was when the dialog closes; a
 *    control marked data-autofocus that arrives later takes focus then.
 * The backdrop is role="presentation": it only catches a mouse-down on
 * itself, and Escape and the close button are the keyboard's way out.
 * Dialogs stack safely: only the top one responds to Escape and holds focus.
 * The layer, stack, focus and keys live in useDialog (lib/design/dialog.ts);
 * this file draws the portal from what it returns.
 */
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../../lib/cx'
import { useDialog } from '../../lib/design/dialog'

/** True while any dialog is open (the shell's own shortcuts stand aside). */
export { dialogOpen } from '../../lib/design/dialog'

/**
 * @prop open             Whether it shows.
 * @prop onClose          Called for Escape, a backdrop click, or the dialog's own close controls.
 * @prop labelledBy       The id of the element that names it (or use `label`).
 * @prop label            A name, when no visible heading names it.
 * @prop describedBy      The id of the element that describes it.
 * @prop role             'dialog' (default) or 'alertdialog' (a question that needs an answer).
 * @prop initialFocus     A ref, or a CSS selector inside the dialog, for the first focus.
 * @prop closeOnBackdrop  Default true.
 * @prop closeOnEscape    Default true.
 * @prop placement        'center' (default) or 'top' (the command palette).
 * @prop className        Classes for the panel.
 */
export interface DialogProps {
  open: boolean
  onClose: () => void
  labelledBy?: string
  label?: string
  describedBy?: string
  role?: 'dialog' | 'alertdialog'
  initialFocus?: RefObject<HTMLElement | null> | string
  closeOnBackdrop?: boolean
  closeOnEscape?: boolean
  placement?: 'center' | 'top'
  className?: string
  children: ReactNode
}

export function Dialog(props: DialogProps): JSX.Element | null {
  return props.open ? <OpenDialog {...props} /> : null
}

function OpenDialog({
  onClose,
  labelledBy,
  label,
  describedBy,
  role = 'dialog',
  initialFocus,
  closeOnBackdrop = true,
  closeOnEscape = true,
  placement = 'center',
  className,
  children
}: DialogProps): JSX.Element | null {
  const { layer, panel, onBackdrop } = useDialog({ onClose, initialFocus, closeOnBackdrop, closeOnEscape })

  return createPortal(
    <div
      className={cx(
        'dialog-scrim fixed inset-0 z-50 flex animate-fade-in justify-center overflow-y-auto px-4',
        placement === 'top' ? 'items-start pt-[12vh]' : 'items-start py-10'
      )}
      role="presentation"
      onMouseDown={onBackdrop}
      data-testid="dialog-backdrop"
    >
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cx('relative w-full animate-dialog-in outline-none', placement === 'top' ? '' : 'my-auto', className)}
      >
        {children}
      </div>
    </div>,
    layer
  )
}
