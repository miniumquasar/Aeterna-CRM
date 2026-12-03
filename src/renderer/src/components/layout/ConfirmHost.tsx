/**
 * Mounted once, in App: the oldest question in stores/confirm.ts, drawn by
 * ConfirmDialog.
 *
 * The container for the design system's confirm dialog: it reads the
 * app-wide queue of questions and answers the one on show, so it lives here
 * rather than in components/ui, whose ConfirmDialog only draws what it is
 * given (03_UI_Spec §7.1; OD-121 (a), P3.170p). ConfirmDialog comes from
 * ui/Confirm because the design system's index hands out neither it nor this
 * host (P3.170u).
 */
import { answerConfirm, usePendingConfirm } from '../../stores/confirm'
import { ConfirmDialog } from '../ui/Confirm'

export function ConfirmHost(): JSX.Element | null {
  const pending = usePendingConfirm()
  if (!pending) return null
  return <ConfirmDialog key={pending.id} options={pending.options} onAnswer={(value) => answerConfirm(pending, value)} />
}
