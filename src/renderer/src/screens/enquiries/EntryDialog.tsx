/**
 * Logging a note, a call or a meeting on an enquiry's timeline, or changing
 * one (block 11C; 02_AppFlow §11.27). Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEntryDialog() holds the
 * form and the call, and EntryDialogView draws what it returns.
 */
import { EntryDialogView } from './EntryDialogView'
import { useEntryDialog, type EntryDialogProps } from './useEntryDialog'

export function EntryDialog(props: EntryDialogProps): JSX.Element {
  return <EntryDialogView {...useEntryDialog(props)} />
}
