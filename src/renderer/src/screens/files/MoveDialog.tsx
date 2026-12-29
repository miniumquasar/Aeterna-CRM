/**
 * The move dialog for many files (block 11B, 08 §5.4; 02_AppFlow §13.12):
 * the ticked files to a sub-folder of their client's folder, or to another
 * client's. Owned by the files domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useMoveDialog() holds the
 * choice, the move and what it came to, and MoveDialogView draws what it
 * returns.
 */
import { MoveDialogView } from './MoveDialogView'
import { useMoveDialog, type MoveDialogProps } from './useMoveDialog'

export type { MoveDialogProps } from './useMoveDialog'

export function MoveDialog(props: MoveDialogProps): JSX.Element {
  return <MoveDialogView {...useMoveDialog(props)} />
}
