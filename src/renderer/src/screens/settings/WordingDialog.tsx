/**
 * The practice's wording for one kind of letter (block 11H; 02_AppFlow
 * §13.21). Owned by the intake domain. The container (03_UI_Spec §7.1):
 * useWordingDialog() holds what is typed; WordingDialogView draws it.
 */
import { WordingDialogView } from './WordingDialogView'
import { useWordingDialog, type WordingDialogProps } from './useWordingDialog'

export function WordingDialog(props: WordingDialogProps): JSX.Element {
  return <WordingDialogView {...useWordingDialog(props)} />
}
