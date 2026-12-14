import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { cx } from '../../lib/cx'

/**
 * Small parts that forms and fact lists share, so the work, comms, clients,
 * practice and AML kits stop drawing their own copies (D-05). Visual only:
 * they draw what they are given and read nothing.
 */

/**
 * Two fields side by side on a wide window, one above the other on a narrow one.
 *
 * @prop children   The two fields (any more wrap onto the next row).
 * @prop className  Extra classes for the grid.
 */
export interface FieldPairProps {
  children: ReactNode
  className?: string
}

export function FieldPair({ children, className }: FieldPairProps): JSX.Element {
  return <div className={cx('grid grid-cols-1 gap-4 sm:grid-cols-2', className)}>{children}</div>
}

/**
 * A form's refusal that names no field, read out as an alert. Draws nothing
 * when it has nothing to say, so a form can always place it.
 *
 * @prop id         Ties it to the form's buttons or fields (`aria-describedby`).
 * @prop children   What went wrong, as content.
 * @prop message    What went wrong, as a sentence; used when `children` is empty.
 *                  `null` or `''` draws nothing.
 * @prop icon       Shows the warning mark before the words (default true).
 * @prop spaced     Leaves a gap above, for a problem under a dialog's fields (default true).
 * @prop className  Extra classes.
 */
export interface FormProblemProps {
  id?: string
  children?: ReactNode
  message?: string | null
  icon?: boolean
  spaced?: boolean
  className?: string
}

export function FormProblem({ id, children, message, icon = true, spaced = true, className }: FormProblemProps): JSX.Element | null {
  const content = children ?? message
  if (content === null || content === undefined || content === false || content === '') return null
  return (
    <p id={id} role="alert" className={cx('flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger', spaced && 'mt-4', className)}>
      {icon && <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />}
      {content}
    </p>
  )
}

/**
 * A label above a value, for a facts list. Place it inside a `<dl>`.
 *
 * @prop label      The fact's name.
 * @prop children   Its value.
 * @prop className  Extra classes for the pair.
 */
export interface FactProps {
  label: string
  children: ReactNode
  className?: string
}

export function Fact({ label, children, className }: FactProps): JSX.Element {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}
