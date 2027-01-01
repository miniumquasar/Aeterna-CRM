/**
 * Writing a proposal or a letter (block 11H; 02_AppFlow §13.17). Owned by the
 * intake domain. The container (03_UI_Spec §7.1): useWriteLetter() holds what
 * is typed; WriteLetterDialogView draws it.
 */
import { WriteLetterDialogView } from './WriteLetterDialogView'
import { useWriteLetter, type WriteLetterDialogProps } from './useWriteLetter'

export function WriteLetterDialog(props: WriteLetterDialogProps): JSX.Element {
  return <WriteLetterDialogView {...useWriteLetter(props)} />
}
