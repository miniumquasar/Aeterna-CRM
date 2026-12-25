/**
 * Settings → Client folders (block 11B, 08 §5.1; listed only while the
 * clientFolders switch is on): where the practice's client folders are kept
 * and how this PC stands to them. A partner chooses the place once; a manager
 * or a partner connects each other PC to it, or this one again after the
 * folder was moved, and opens the folder; everyone sees where things stand.
 * Managers and partners also see this PC's path and the last scan. Owned by
 * the files domain.
 *
 * The container (03_UI_Spec §7.1): useClientFoldersSection() holds the query
 * and the actions; this picks the loading, problem or switched-off state, or
 * ClientFoldersSectionView with what the hook returns.
 */
import { FolderTree } from 'lucide-react'
import { EmptyState, Loading, LoadProblem } from '@renderer/components/ui'
import { ClientFoldersSectionView } from './ClientFoldersSectionView'
import { useClientFoldersSection } from './useClientFoldersSection'

export default function ClientFoldersSection(): JSX.Element {
  const f = useClientFoldersSection()
  if (f.state === 'loading') return <Loading label="Reading where client folders are kept…" />
  if (f.state === 'error') return <LoadProblem size="sm" title="The client folders’ place couldn’t be read" error={f.error} onRetry={f.retry} retrying={f.retrying} />
  if (f.state === 'off') return <EmptyState size="sm" icon={FolderTree} title="Client folders aren’t switched on" body="This version of AETERNA CRM keeps client files in the Documents tab of each client’s file." />
  return <ClientFoldersSectionView {...f} />
}
