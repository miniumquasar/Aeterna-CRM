/**
 * The file dialog (block 11B, 08 §5.4; 02_AppFlow §13.12): one file's name,
 * note and folder, and a move to another client. Owned by the files domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useFileDialog() holds the
 * form, its check and the save, and FileDialogView draws what it returns.
 */
import { FileDialogView } from './FileDialogView'
import { useFileDialog, type FileDialogProps } from './useFileDialog'

export type { FileDialogProps } from './useFileDialog'

export function FileDialog(props: FileDialogProps): JSX.Element {
  return <FileDialogView {...useFileDialog(props)} />
}
