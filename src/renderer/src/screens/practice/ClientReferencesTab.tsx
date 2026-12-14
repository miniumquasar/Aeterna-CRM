/**
 * The client file's References tab: the references on the client record
 * and its registers (sealed ones shown only on request), the ones worked
 * out from them, the client's further references, the agent authorisations
 * per tax service with the posted code's standing, the client's permission
 * for the practice to hold their government sign-in, and the stored logins.
 * Owned by the references domain.
 *
 * The container (03_UI_Spec §7.1): useClientReferencesTab() holds the query,
 * the dialogs and Withdraw permission; this picks the problem or loading
 * state, or ClientReferencesTabView with what the hook returns.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientReferencesTabView } from './ClientReferencesTabView'
import { useClientReferencesTab } from './useClientReferencesTab'

export default function ClientReferencesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientReferencesTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The references" />
  if (t.state === 'loading') return <Loading label="Loading the references…" />
  return <ClientReferencesTabView {...t} />
}
