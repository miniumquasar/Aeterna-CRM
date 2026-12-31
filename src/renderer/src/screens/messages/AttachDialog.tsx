/**
 * Attaching a held message to a client or an open enquiry (block 11C;
 * 02_AppFlow §13.13). Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAttachDialog() holds the
 * form and the calls, and AttachDialogView draws what it returns.
 */
import { AttachDialogView } from './AttachDialogView'
import { useAttachDialog, type AttachDialogProps } from './useAttachDialog'

export function AttachDialog(props: AttachDialogProps): JSX.Element {
  return <AttachDialogView {...useAttachDialog(props)} />
}
