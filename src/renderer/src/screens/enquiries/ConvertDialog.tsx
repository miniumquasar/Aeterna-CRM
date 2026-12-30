/**
 * Converting an enquiry to a client (block 11C; 02_AppFlow §13.13): what will happen
 * and what goes with it, said before it is done; the code, and the type when
 * it isn't known yet. On success the client's file opens. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useConvertDialog() holds the
 * form and the calls, and ConvertDialogView draws what it returns.
 */
import { ConvertDialogView } from './ConvertDialogView'
import { useConvertDialog, type ConvertDialogProps } from './useConvertDialog'

export function ConvertDialog(props: ConvertDialogProps): JSX.Element {
  return <ConvertDialogView {...useConvertDialog(props)} />
}
