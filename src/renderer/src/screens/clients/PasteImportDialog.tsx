/**
 * Adding a short list of clients pasted from a spreadsheet, in three steps:
 * paste the cells; say what each column holds (worked out from the
 * headings, or the cells); check what will be added and why any row is left
 * out; then add them. Managers and partners. The master workbook goes
 * through Import instead.
 *
 * The container: usePasteImportDialog() holds the state and the calls, and
 * PasteImportDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { PasteImportDialogView } from './PasteImportDialogView'
import { usePasteImportDialog } from './usePasteImportDialog'

export function PasteImportDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const state = usePasteImportDialog(onClose)
  return <PasteImportDialogView onClose={onClose} {...state} />
}
