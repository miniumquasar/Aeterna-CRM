/**
 * Marking an enquiry as lost (block 11C; 02_AppFlow §13.13): why, a note, and
 * the day what the practice holds of them is erased. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLostDialog() holds the
 * form and the call, and LostDialogView draws what it returns.
 */
import { LostDialogView } from './LostDialogView'
import { useLostDialog, type LostDialogProps } from './useLostDialog'

export function LostDialog(props: LostDialogProps): JSX.Element {
  return <LostDialogView {...useLostDialog(props)} />
}
