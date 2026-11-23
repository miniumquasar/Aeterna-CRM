/**
 * The client file's Deadlines tab: the client's open deadlines with the
 * basis for each, what can't be worked out yet (and where to put it
 * right), the periods kept as history (07 §6), and the filed and
 * not-needed ones; and Add a deadline, the editor for a deadline added by
 * hand (07 §36.6). Owned by the compliance domain.
 *
 * The container: useClientDeadlinesTab() holds the tab's state and calls,
 * and ClientDeadlinesTabView draws them; useDeadlineEditor() holds the
 * editor's, and DeadlineEditorView draws it (03_UI_Spec §7.1, OD-2 strict);
 * useStopDeadlines() holds Stop deadlines… (07 §36.5), and
 * StopDeadlinesView draws it with the banner "Deadlines stopped from
 * {date}" and Undo. Adding is offered once the deadlines have loaded, and
 * only while the practice acts for the client; stopping, once they have
 * loaded, for any client but a former one (a winding-down client is the
 * one that needs it), to managers and partners.
 */
import { CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientDeadlinesTabView } from './ClientDeadlinesTabView'
import { DeadlineEditorView } from './manual/DeadlineEditorView'
import { useDeadlineEditor } from './manual/useDeadlineEditor'
import { StopDeadlinesView } from './stop/StopDeadlinesView'
import { useStopDeadlines } from './stop/useStopDeadlines'
import { useClientDeadlinesTab } from './useClientDeadlinesTab'

export default function ClientDeadlinesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const tab = useClientDeadlinesTab(clientId)
  const editor = useDeadlineEditor(clientId, { available: !tab.problem && !!tab.data && !tab.data.noLonger })
  const d = tab.problem ? undefined : tab.data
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
    </div>
  )
}
