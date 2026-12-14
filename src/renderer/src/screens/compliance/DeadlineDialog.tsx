/**
 * One deadline: why it is due when it is, who has it, and how it was
 * closed; with Mark filed (the date, a reference, optionally logging the
 * HMRC submission), Not needed (with a reason), Reopen, and, for managers
 * and partners, who it is with and Treat as history or Treat as live work
 * (07 §6: an open period kept off the worklist, or put back on it).
 * Owned by the compliance domain.
 *
 * The container: useDeadlineDialog() holds the state and the calls, and
 * DeadlineDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { DeadlineRow } from '@shared/contracts/compliance'
import { DeadlineDialogView } from './DeadlineDialogView'
import { useDeadlineDialog, type DeadlineDialogMode } from './useDeadlineDialog'

export type { DeadlineDialogMode } from './useDeadlineDialog'

export interface DeadlineDialogProps {
  deadline: DeadlineRow
  /** Opened straight onto a form (the row's Mark filed button), or onto the details. */
  mode?: DeadlineDialogMode
  onClose: () => void
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink?: boolean
}

export function DeadlineDialog({ deadline, mode = 'details', onClose, showClientLink = false }: DeadlineDialogProps): JSX.Element {
  const state = useDeadlineDialog(deadline, mode, onClose)
  return <DeadlineDialogView {...state} showClientLink={showClientLink} />
}
