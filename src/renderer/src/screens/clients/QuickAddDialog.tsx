/**
 * Quick add: a client from just a name and a type, with the next code given
 * (or the practice's own). Everything else is filled in on the client file.
 * Says so if the practice already has a client of that name.
 *
 * The container: useQuickAddDialog() holds the state and the calls, and
 * QuickAddDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { QuickAddDialogView } from './QuickAddDialogView'
import { useQuickAddDialog } from './useQuickAddDialog'

export function QuickAddDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useQuickAddDialog(onClose)
  return <QuickAddDialogView onClose={onClose} {...state} />
}
