/**
 * "Update the client from Companies House": what the register says against
 * what the client record holds, field by field, with a tick for each field
 * to bring in. Only fields that differ can be chosen; applying them is
 * recorded as the person's own change, and the client's deadlines follow.
 *
 * The container: useUpdateFromCompaniesHouseDialog() holds the dialog's
 * read, its update and the fields ticked, and
 * UpdateFromCompaniesHouseDialogView draws them (03_UI_Spec §7.1, OD-2
 * strict).
 */
import { UpdateFromCompaniesHouseDialogView } from './UpdateFromCompaniesHouseDialogView'
import { useUpdateFromCompaniesHouseDialog } from './useUpdateFromCompaniesHouseDialog'

export function UpdateFromCompaniesHouseDialog({ clientId, clientName, onClose }: { clientId: number; clientName: string; onClose: () => void }): JSX.Element {
  return <UpdateFromCompaniesHouseDialogView {...useUpdateFromCompaniesHouseDialog(clientId, clientName, onClose)} />
}
