/**
 * Clients: every client the person may see, a page at a time. Current
 * clients by default, or no-longer clients, or everyone; a search across
 * names, trading and other names, codes, company numbers and references;
 * filters by type, status, who looks after them and service; sortable
 * columns; tick boxes with assign and change status; Quick add and a pasted
 * list. ↑ ↓ move through the rows, Enter opens a client file, / searches,
 * N adds a client.
 *
 * Links can open it filtered: { assignee: 'me' | 'unassigned' | id, status, type, service, view, search }.
 *
 * While the `clientFolders` switch is on (block 11B; 02_AppFlow §11.4) the
 * screen has two tabs under its title, Clients and Files: { tab: 'files' }
 * shows the list of every client's files (screens/files/FilesTab), and
 * anything else the client list. With the switch off there are no tabs.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientsScreen() holds the
 * queries, the changes, the list's state, the link, the shortcuts and which
 * dialog is open; ClientsScreenView draws what it returns, and its dialog
 * slot gets Quick add or Paste a list while one is open.
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { Files, Users } from 'lucide-react'
import { Loading, Tabs } from '@renderer/components/ui'
import { currentSwitches } from '@renderer/lib/switches'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ClientsScreenView } from './ClientsScreenView'
import { PasteImportDialog } from './PasteImportDialog'
import { QuickAddDialog } from './QuickAddDialog'
import { useClientsScreen } from './useClientsScreen'

const FilesTab = lazy(() => import('@renderer/screens/files/FilesTab'))

const TABS = [
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'files', label: 'Files', icon: Files }
] as const

export default function ClientsScreen({ params }: ScreenProps): JSX.Element {
  // The tab is the screen's own: the client list reads every other part of a link, once, and takes it off the route.
  const { tab: asked, ...link } = params
  const s = useClientsScreen(link)
  // Whether this copy shows the Files list beside the client list (the `clientFolders` switch; block 11B).
  const withFiles = currentSwitches().clientFolders
  const tab = asked === 'files' ? 'files' : 'clients'
  const strip = (panel: ReactNode): ReactNode => (
    <Tabs label="Clients" tabs={TABS} value={tab} onChange={(id) => navigate('clients', id === 'files' ? { tab: 'files' } : {}, { replace: true })}>
      {panel}
    </Tabs>
  )
  const files =
    tab === 'files' ? (
      <Suspense fallback={<Loading />}>
        <FilesTab />
      </Suspense>
    ) : null
  return (
    <ClientsScreenView
      {...s}
      tabs={withFiles ? { strip, files } : undefined}
      dialogs={
        <>
          {s.adding && <QuickAddDialog onClose={s.closeAdding} />}
          {s.pasting && <PasteImportDialog onClose={s.closePasting} />}
        </>
      }
    />
  )
}
