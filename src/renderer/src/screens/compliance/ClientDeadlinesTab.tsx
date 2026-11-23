/**
 * The client file's Deadlines tab: the client's open deadlines with the
 * basis for each, what can't be worked out yet (and where to put it
 * right), the periods kept as history (07 §6), and the filed and
 * not-needed ones; and Add a deadline, the editor for a deadline added by
 * hand (07 §36.6). Owned by the compliance domain.
 *
 * The container: useClientDeadlinesTab() holds the tab's state and calls,
 * and ClientDeadlinesTabView draws them; useDeadlineEditor() holds the
 * editor's, and DeadlineEditorView draws it (03_UI_Spec §7.1, OD-2 strict).
 * Adding is offered once the deadlines have loaded, and only while the
 * practice acts for the client.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientDeadlinesTabView } from './ClientDeadlinesTabView'
import { DeadlineEditorView } from './manual/DeadlineEditorView'
import { useDeadlineEditor } from './manual/useDeadlineEditor'
import { useClientDeadlinesTab } from './useClientDeadlinesTab'

export default function ClientDeadlinesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const tab = useClientDeadlinesTab(clientId)
  const editor = useDeadlineEditor(clientId, { available: !tab.problem && !!tab.data && !tab.data.noLonger })
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <DeadlineEditorView {...editor} />
      <ClientDeadlinesTabView {...tab} />
    </div>
  )
}
