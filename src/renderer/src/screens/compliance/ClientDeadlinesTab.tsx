/**
 * The client file's Deadlines tab: the client's open deadlines with the
 * basis for each, what can't be worked out yet (and where to put it
 * right), the periods kept as history (07 §6), and the filed and
 * not-needed ones. Owned by the compliance domain.
 *
 * The container: useClientDeadlinesTab() holds the state and the calls, and
 * ClientDeadlinesTabView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientDeadlinesTabView } from './ClientDeadlinesTabView'
import { useClientDeadlinesTab } from './useClientDeadlinesTab'

export default function ClientDeadlinesTab({ clientId }: ClientFileTabProps): JSX.Element {
  return <ClientDeadlinesTabView {...useClientDeadlinesTab(clientId)} />
}
