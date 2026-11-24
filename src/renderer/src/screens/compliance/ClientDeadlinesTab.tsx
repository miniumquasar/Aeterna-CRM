/**
 * The client file's Deadlines tab: the client's open deadlines with the
 * basis for each, what can't be worked out yet (and where to put it
 * right), the periods kept as history (07 §6), and the filed and
 * not-needed ones; Add a deadline, the editor for a deadline added by hand
 * (07 §36.6); and the Accounting periods card (07 §36.7). Owned by the
 * compliance domain.
 *
 * The container: useClientDeadlinesTab() holds the tab's state and calls,
 * and ClientDeadlinesTabView draws them; useDeadlineEditor() holds the
 * editor's, and DeadlineEditorView draws it (03_UI_Spec §7.1, OD-2 strict);
 * useStopDeadlines() holds Stop deadlines… (07 §36.5), and
 * StopDeadlinesView draws it with the banner "Deadlines stopped from
 * {date}" and Undo; useAccountingPeriods() holds the Accounting periods
 * card and its Change the accounting period… dialog, and
 * AccountingPeriodsView draws them below the deadlines. Adding and the
 * periods card are offered once the deadlines have loaded, and only while
 * the practice acts for the client; stopping, once they have loaded, for
 * any client but a former one (a winding-down client is the one that needs
 * it), to managers and partners.
 */
import { CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientDeadlinesTabView } from './ClientDeadlinesTabView'
import { DeadlineEditorView } from './manual/DeadlineEditorView'
import { useDeadlineEditor } from './manual/useDeadlineEditor'
import { AccountingPeriodsView } from './periods/AccountingPeriodsView'
import { useAccountingPeriods } from './periods/useAccountingPeriods'
import { StopDeadlinesView } from './stop/StopDeadlinesView'
import { useStopDeadlines } from './stop/useStopDeadlines'
import { useClientDeadlinesTab } from './useClientDeadlinesTab'

export default function ClientDeadlinesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const tab = useClientDeadlinesTab(clientId)
  const d = tab.problem ? undefined : tab.data
  const actsFor = !!d && !d.noLonger
  const editor = useDeadlineEditor(clientId, { available: actsFor })
  const periods = useAccountingPeriods(clientId, { available: actsFor })
  const stop = useStopDeadlines(clientId, {
    available: !!d && d.client.noLonger !== CLIENT_STATUS_LABELS.former_client,
    stoppedOn: d?.stoppedOn ?? null,
    tradingStoppedOn: d?.tradingStoppedOn ?? null
  })
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <StopDeadlinesView {...stop} />
      <DeadlineEditorView {...editor} />
      <ClientDeadlinesTabView {...tab} />
      <AccountingPeriodsView {...periods} />
    </div>
  )
}
