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
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientsScreen() holds the
 * queries, the changes, the list's state, the link, the shortcuts and which
 * dialog is open; ClientsScreenView draws what it returns, and its dialog
 * slot gets Quick add or Paste a list while one is open.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { ClientsScreenView } from './ClientsScreenView'
import { PasteImportDialog } from './PasteImportDialog'
import { QuickAddDialog } from './QuickAddDialog'
import { useClientsScreen } from './useClientsScreen'

export default function ClientsScreen({ params }: ScreenProps): JSX.Element {
  const s = useClientsScreen(params)
  return (
    <ClientsScreenView
      {...s}
      dialogs={
        <>
          {s.adding && <QuickAddDialog onClose={s.closeAdding} />}
          {s.pasting && <PasteImportDialog onClose={s.closePasting} />}
        </>
      }
    />
  )
}
