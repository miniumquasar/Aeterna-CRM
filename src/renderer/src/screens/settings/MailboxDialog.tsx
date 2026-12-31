/**
 * Adding a mailbox, or changing one (block 11D, 08 §7.1). Owned by the
 * messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useMailboxDialog() holds the
 * form and the calls, and MailboxDialogView draws what it returns.
 */
import { MailboxDialogView } from './MailboxDialogView'
import { useMailboxDialog, type MailboxDialogProps } from './useMailboxDialog'

export function MailboxDialog(props: MailboxDialogProps): JSX.Element {
  return <MailboxDialogView {...useMailboxDialog(props)} />
}
