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
 * While a Phase 11 switch is on (02_AppFlow §11.4) the screen has tabs under
 * its title: Clients; Enquiries, with `enquiries` ({ tab: 'enquiries' },
 * screens/enquiries/EnquiriesTab); Onboarding, with `onboarding` ({ tab:
 * 'onboarding' }, screens/onboarding/OnboardingTab); and Files, with
 * `clientFolders` ({ tab: 'files' }, the list of every client's files,
 * screens/files/FilesTab). Anything else asked for is the client list. With
 * all of them off there are no tabs.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientsScreen() holds the
 * queries, the changes, the list's state, the link, the shortcuts and which
 * dialog is open; ClientsScreenView draws what it returns, and its dialog
 * slot gets Quick add or Paste a list while one is open.
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { ClipboardCheck, Files, Inbox, Users } from 'lucide-react'
import { Loading, Tabs } from '@renderer/components/ui'
import { currentSwitches } from '@renderer/lib/switches'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ClientsScreenView } from './ClientsScreenView'
import { PasteImportDialog } from './PasteImportDialog'
import { QuickAddDialog } from './QuickAddDialog'
import { useClientsScreen } from './useClientsScreen'

const EnquiriesTab = lazy(() => import('@renderer/screens/enquiries/EnquiriesTab'))
const OnboardingTab = lazy(() => import('@renderer/screens/onboarding/OnboardingTab'))
const FilesTab = lazy(() => import('@renderer/screens/files/FilesTab'))

/** The lists beside the client list, each with the switch it waits for. */
const OTHERS = [
  { id: 'enquiries', label: 'Enquiries', icon: Inbox, behind: 'enquiries', List: EnquiriesTab },
  { id: 'onboarding', label: 'Onboarding', icon: ClipboardCheck, behind: 'onboarding', List: OnboardingTab },
  { id: 'files', label: 'Files', icon: Files, behind: 'clientFolders', List: FilesTab }
] as const

export default function ClientsScreen({ params }: ScreenProps): JSX.Element {
  // The tab is the screen's own: the client list reads every other part of a link, once, and takes it off the route.
  const { tab: asked, ...link } = params
  const s = useClientsScreen(link)
  // The lists this copy shows beside the client list, by the switches that are on.
  const switches = currentSwitches()
  const others = OTHERS.filter((other) => switches[other.behind])
  const shown = others.find((other) => other.id === asked)
  const tabs = [{ id: 'clients', label: 'Clients', icon: Users }, ...others.map(({ id, label, icon }) => ({ id, label, icon }))]
  const strip = (panel: ReactNode): ReactNode => (
    <Tabs label="Clients" tabs={tabs} value={shown?.id ?? 'clients'} onChange={(id) => navigate('clients', id === 'clients' ? {} : { tab: id }, { replace: true })}>
      {panel}
    </Tabs>
  )
  const other = shown && (
    <Suspense fallback={<Loading />}>
      <shown.List />
    </Suspense>
  )
  return (
    <ClientsScreenView
      {...s}
      tabs={others.length > 0 ? { strip, other: other ?? null } : undefined}
      dialogs={
        <>
          {s.adding && <QuickAddDialog onClose={s.closeAdding} />}
          {s.pasting && <PasteImportDialog onClose={s.closePasting} />}
        </>
      }
    />
  )
}
