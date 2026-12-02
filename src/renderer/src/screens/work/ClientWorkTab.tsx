/**
 * The client file's Work tab: the balance (owed, overdue, held), open
 * tasks, unbilled work in progress with Bill, the invoices and recent
 * receipts, each with a way to add one. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientWorkTab() holds the
 * query, Bill unbilled, the dialog open and where All tasks and All work in
 * progress go; this picks the problem or loading state, or ClientWorkTabView
 * with what the hook returns.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientWorkTabView } from './ClientWorkTabView'
import { useClientWorkTab } from './useClientWorkTab'

export default function ClientWorkTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientWorkTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The work" />
  if (t.state === 'loading') return <Loading label="Loading the work…" />
  return <ClientWorkTabView {...t} />
}
