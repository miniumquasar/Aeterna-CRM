/**
 * The client file's Documents tab: the files stored for the client in the
 * data folder's documents folder (so backups carry them), by category, with
 * Add (the file dialog copies them in), Open, Show in folder, Change (name,
 * category, note) and, for partners, Delete. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientDocumentsTab()
 * holds the tab's state and calls, and ClientDocumentsTabView draws them;
 * while a document is being changed, DocumentDialog fills the view's dialog
 * slot, drawing DocumentDialogView from useDocumentDialog().
 */
import type { ClientDocument } from '@shared/contracts/comms'
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientDocumentsTabView, DocumentDialogView } from './ClientDocumentsTabView'
import { useClientDocumentsTab, useDocumentDialog } from './useClientDocumentsTab'

export default function ClientDocumentsTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientDocumentsTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The documents" />
  if (t.state === 'loading') return <Loading label="Loading the documents…" />
  return <ClientDocumentsTabView {...t} dialog={t.editing && <DocumentDialog doc={t.editing} onClose={t.closeEditing} />} />
}

function DocumentDialog({ doc, onClose }: { doc: ClientDocument; onClose: () => void }): JSX.Element {
  return <DocumentDialogView {...useDocumentDialog(doc, onClose)} />
}
