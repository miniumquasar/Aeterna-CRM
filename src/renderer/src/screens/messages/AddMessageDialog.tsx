/**
 * Adding a message to the review list by hand (block 11C, 08 §6;
 * 02_AppFlow §13.13): one that came another way than a mailbox or the
 * WhatsApp link the app reads. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAddMessageDialog() holds
 * the form and the calls, and AddMessageDialogView draws what it returns.
 */
import { AddMessageDialogView } from './AddMessageDialogView'
import { useAddMessageDialog, type AddMessageDialogProps } from './useAddMessageDialog'

export function AddMessageDialog(props: AddMessageDialogProps): JSX.Element {
  return <AddMessageDialogView {...useAddMessageDialog(props)} />
}
