/**
 * The client file's Issues tab: the data issues about this client, open
 * ones first, worked through one at a time (the dialog moves down the list,
 * P5.36) or many with the tick boxes. Owned by the aml domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientIssuesTab() holds
 * the read, the view, the tick boxes and the issue open in its dialog; this
 * picks the problem or loading state, or ClientIssuesTabView with what the
 * hook returns.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientIssuesTabView } from './ClientIssuesTabView'
import { useClientIssuesTab } from './useClientIssuesTab'

export default function ClientIssuesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientIssuesTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The issues" />
  if (t.state === 'loading') return <Loading label="Loading the issues…" />
  return <ClientIssuesTabView {...t} />
}
