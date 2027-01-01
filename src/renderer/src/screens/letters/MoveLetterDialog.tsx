/**
 * Saying what became of a letter (block 11H; 02_AppFlow §13.19): it went, it
 * was accepted, signed or answered, declined, or withdrawn. Owned by the
 * intake domain. The container (03_UI_Spec §7.1): useMoveLetter() holds the
 * form; MoveLetterDialogView draws it.
 */
import { MoveLetterDialogView } from './MoveLetterDialogView'
import { useMoveLetter, type MoveLetterDialogProps } from './useMoveLetter'

export function MoveLetterDialog(props: MoveLetterDialogProps): JSX.Element {
  return <MoveLetterDialogView {...useMoveLetter(props)} />
}
