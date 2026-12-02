/**
 * The client file's AML tab: the client's standing from its latest check
 * (risk, review date, due diligence, ID evidence, screening), the
 * retention rule, Record a check or a review, and every check on file,
 * newest first; a row opens it to edit. Owned by the aml domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientAmlTab() holds the
 * client's AML file, the latest check and which check the dialog is open
 * on; this draws ClientAmlTabView with what it returns, filling the dialog
 * slot with AmlCheckDialog (the check open, or none for a new one, for this
 * client) while it is open.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { AmlCheckDialog } from '@renderer/screens/aml/AmlCheckDialog'
import { ClientAmlTabView } from './ClientAmlTabView'
import { useClientAmlTab } from './useClientAmlTab'

export default function ClientAmlTab({ clientId }: ClientFileTabProps): JSX.Element {
  const s = useClientAmlTab(clientId)
  return <ClientAmlTabView {...s} dialog={s.open && <AmlCheckDialog check={s.open.check} client={s.client} defaultKind={s.newKind} onClose={s.closeCheck} />} />
}
