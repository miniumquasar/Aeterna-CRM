/**
 * The client's full record, in four groups: details, references, contact
 * and practice. References are checked as they are typed, and one that
 * fails is still saved, with a note and a flag under Issues. Only what
 * changed is sent. An edit that changes what HMRC's identity rests on (the
 * VAT number, the name, the trading name or the VAT registration date) is
 * checked against the practice's data first, and the person is asked
 * before it is saved when there is something to know (useIdentityRecheck).
 * A manager or partner can delete the client from here,
 * which is refused while records the practice must keep exist (Former
 * client is offered instead).
 *
 * The container: useClientEditDialog() holds the state and the calls, and
 * ClientEditDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { Client } from '@shared/contracts/clients'
import { ClientEditDialogView } from './ClientEditDialogView'
import { useClientEditDialog, type Group } from './useClientEditDialog'

export function ClientEditDialog({ client, onClose, startAt = 'details' }: { client: Client; onClose: () => void; startAt?: Group }): JSX.Element {
  const state = useClientEditDialog(client, onClose, startAt)
  return <ClientEditDialogView client={client} onClose={onClose} {...state} />
}
