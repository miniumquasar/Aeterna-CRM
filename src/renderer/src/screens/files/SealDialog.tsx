/**
 * The seal and unseal dialogs (block 11B, 08 §5.5; 02_AppFlow §13.12): one
 * file or many into the app's encrypted store, or out of it again into the
 * client's folder. Owned by the files domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useSealDialog() holds the
 * choice, the action and what it came to, and SealDialogView draws what it
 * returns.
 */
import { SealDialogView } from './SealDialogView'
import { useSealDialog, type SealDialogProps } from './useSealDialog'

export type { SealDialogProps } from './useSealDialog'

export function SealDialog(props: SealDialogProps): JSX.Element {
  return <SealDialogView {...useSealDialog(props)} />
}
