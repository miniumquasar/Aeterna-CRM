/**
 * New group reminder (block 11E, 08 §7.5): who it is for and what it says,
 * then who gets it and who doesn't, and Send. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1): useNewGroupDialog() holds the reads, what
 * was typed and the sending; NewGroupDialogView draws what it returns.
 */
import { NewGroupDialogView } from './NewGroupDialogView'
import { useNewGroupDialog } from './useNewGroupDialog'

export interface NewGroupDialogProps {
  /** Seconds from one email to the next. */
  seconds: number
  started: (id: number) => void
  onClose: () => void
}

export function NewGroupDialog({ seconds, started, onClose }: NewGroupDialogProps): JSX.Element {
  return <NewGroupDialogView {...useNewGroupDialog(started)} seconds={seconds} onClose={onClose} />
}
