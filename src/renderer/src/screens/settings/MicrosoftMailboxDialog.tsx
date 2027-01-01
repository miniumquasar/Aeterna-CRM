/**
 * Adding a mailbox at Microsoft 365, or changing one (block 11I, 08 §7.6).
 * Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useMicrosoftMailboxDialog()
 * holds the form and the calls, and MicrosoftMailboxDialogView draws what it
 * returns.
 */
import { MicrosoftMailboxDialogView } from './MicrosoftMailboxDialogView'
import { useMicrosoftMailboxDialog, type MicrosoftMailboxDialogProps } from './useMicrosoftMailboxDialog'

export function MicrosoftMailboxDialog(props: MicrosoftMailboxDialogProps): JSX.Element {
  return <MicrosoftMailboxDialogView {...useMicrosoftMailboxDialog(props)} />
}
