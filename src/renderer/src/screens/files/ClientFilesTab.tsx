/**
 * The client file's Files tab (block 11B, 08 §5.3): the client's folder as
 * the index has it. It takes the Documents tab's place while the
 * `clientFolders` switch is on (screens/clients/clientFileTabs.ts), under
 * the same id, so every link to the tab still works. Owned by the files
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientFilesTab() holds
 * the tab's state and calls, and ClientFilesTabView draws them; while a file
 * is being changed, FileDialog fills the view's dialog slot, from its own
 * hook.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientFilesTabView } from './ClientFilesTabView'
import { FileDialog } from './FileDialog'
import { MoveDialog } from './MoveDialog'
import { SealDialog } from './SealDialog'
import { TagPicker } from './TagPicker'
import { useClientFilesTab } from './useClientFilesTab'

export default function ClientFilesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientFilesTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The files" />
  if (t.state === 'loading') return <Loading label="Loading the files…" />
  // One dialog at a time: the file dialog, the tag picker, the move dialog, or the seal or unseal dialog, each for the file or files it was opened on.
  const dialog = t.editing ? (
    <FileDialog key={t.editing.id} file={t.editing} clientId={clientId} subFolders={t.subFolders} onClose={t.closeEditing} />
  ) : t.tagging ? (
    <TagPicker files={t.tagging} onClose={t.closeTagging} />
  ) : t.moving ? (
    <MoveDialog files={t.moving} clientId={clientId} subFolders={t.subFolders} onClose={t.closeMoving} />
  ) : t.sealing ? (
    <SealDialog mode={t.sealing.mode} files={t.sealing.files} clientId={clientId} subFolders={t.subFolders} onClose={t.closeSealing} />
  ) : null
  return <ClientFilesTabView {...t} dialog={dialog} />
}
