/**
 * Emailing a letter with its PDF (block 11H; 02_AppFlow §13.18). Owned by the
 * intake domain. The container (03_UI_Spec §7.1): useSendLetter() holds the
 * email; SendLetterDialogView draws it.
 */
import { SendLetterDialogView } from './SendLetterDialogView'
import { useSendLetter, type SendLetterDialogProps } from './useSendLetter'

export function SendLetterDialog(props: SendLetterDialogProps): JSX.Element {
  return <SendLetterDialogView {...useSendLetter(props)} />
}
