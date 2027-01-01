/**
 * One service of the practice's fee table, to change or to add (block 11H;
 * 02_AppFlow §13.20). Owned by the intake domain. The container (03_UI_Spec
 * §7.1): useFeeDialog() holds the form; FeeDialogView draws it.
 */
import { FeeDialogView } from './FeeDialogView'
import { useFeeDialog, type FeeDialogProps } from './useFeeDialog'

export function FeeDialog(props: FeeDialogProps): JSX.Element {
  return <FeeDialogView {...useFeeDialog(props)} />
}
