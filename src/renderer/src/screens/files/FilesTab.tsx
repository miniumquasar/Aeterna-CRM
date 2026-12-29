/**
 * The Files list across clients: every client's files the person may see, a
 * page at a time, searched by name and note and filtered by tag, type of
 * file, day and state (block 11B, 08 §5.3; 02_AppFlow §11.4). It is the
 * Clients screen's second tab while the `clientFolders` switch is on. Owned
 * by the files domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useFilesTab() holds the
 * queries, the list's state and the ticks; FilesTabView draws what it
 * returns; and one dialog at a time is drawn here on the ticked files, the
 * tag picker or the seal dialog, each from its own hook.
 */
import { FilesTabView } from './FilesTabView'
import { SealDialog } from './SealDialog'
import { TagPicker } from './TagPicker'
import { useFilesTab } from './useFilesTab'

/** The seal dialog asks no client's folders when it seals: sealing takes a file out of its folder, whoever's it is. */
const NO_FOLDERS: readonly string[] = []

export default function FilesTab(): JSX.Element {
  const t = useFilesTab()
  const dialog = t.tagging ? (
    <TagPicker files={t.tagging} onClose={t.closeTagging} />
  ) : t.sealing && t.sealing.length > 0 ? (
    <SealDialog mode="seal" files={t.sealing} clientId={t.sealing[0].client.id} subFolders={NO_FOLDERS} onClose={t.closeSealing} />
  ) : null
  return <FilesTabView {...t} dialog={dialog} />
}
