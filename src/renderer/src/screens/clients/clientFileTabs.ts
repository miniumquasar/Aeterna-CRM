/**
 * The client file's tabs, in order. Every tab is pre-wired here; each
 * domain fills in its own tab's component, which gets the client's id:
 * overview, contacts and registers (clients), deadlines (compliance), work
 * (work), aml and issues (aml), communications and documents (comms),
 * references (references), companiesHouse and hmrc (integrations).
 *
 * While the `clientFolders` switch is on (block 11B, 08 §5.3), the tab whose
 * id is `documents` is the files domain's Files tab: titled "Files" and
 * drawing ClientFilesTab, under the same id, so every link to the tab still
 * works. With the switch off the list is the twelve tabs below, unchanged.
 * CLIENT_FILE_TABS is that list for the switches the page goes by.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { Building2, CalendarClock, FileText, FolderKanban, FolderOpen, IdCard, Landmark, LayoutDashboard, ListTree, MessagesSquare, ShieldCheck, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import type { Role } from '@shared/domain/roles'
import type { FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { currentSwitches } from '@renderer/lib/switches'

export interface ClientFileTabProps {
  clientId: number
}

export type ClientFileTabId =
  | 'overview'
  | 'contacts'
  | 'registers'
  | 'deadlines'
  | 'work'
  | 'aml'
  | 'communications'
  | 'documents'
  | 'references'
  | 'companiesHouse'
  | 'hmrc'
  | 'issues'

export interface ClientFileTab {
  id: ClientFileTabId
  title: string
  icon: LucideIcon
  minRole: Role
  component: LazyExoticComponent<ComponentType<ClientFileTabProps>>
}

type TabModule = { default: ComponentType<ClientFileTabProps> }
const tab = (load: () => Promise<TabModule>): LazyExoticComponent<ComponentType<ClientFileTabProps>> => lazy(load)

const TABS: readonly ClientFileTab[] = [
  { id: 'overview', title: 'Overview', icon: LayoutDashboard, minRole: 'staff', component: tab(() => import('./tabs/OverviewTab')) },
  { id: 'contacts', title: 'Contacts', icon: Users, minRole: 'staff', component: tab(() => import('./tabs/ContactsTab')) },
  { id: 'registers', title: 'Registers', icon: ListTree, minRole: 'staff', component: tab(() => import('./tabs/RegistersTab')) },
  { id: 'deadlines', title: 'Deadlines', icon: CalendarClock, minRole: 'staff', component: tab(() => import('../compliance/ClientDeadlinesTab')) },
  { id: 'work', title: 'Work', icon: FolderKanban, minRole: 'staff', component: tab(() => import('../work/ClientWorkTab')) },
  { id: 'aml', title: 'AML', icon: ShieldCheck, minRole: 'staff', component: tab(() => import('../compliance/ClientAmlTab')) },
  { id: 'communications', title: 'Communications', icon: MessagesSquare, minRole: 'staff', component: tab(() => import('../comms/ClientCommsTab')) },
  { id: 'documents', title: 'Documents', icon: FileText, minRole: 'staff', component: tab(() => import('../comms/ClientDocumentsTab')) },
  { id: 'references', title: 'References', icon: IdCard, minRole: 'staff', component: tab(() => import('../practice/ClientReferencesTab')) },
  { id: 'companiesHouse', title: 'Companies House', icon: Landmark, minRole: 'staff', component: tab(() => import('../companies-house/ClientCompaniesHouseTab')) },
  { id: 'hmrc', title: 'HMRC', icon: Building2, minRole: 'staff', component: tab(() => import('../hmrc/ClientHmrcTab')) },
  { id: 'issues', title: 'Issues', icon: TriangleAlert, minRole: 'staff', component: tab(() => import('../data/ClientIssuesTab')) }
]

/** The Files tab, which takes the Documents tab's place, and its id, while client folders are switched on. */
const FILES: ClientFileTab = { id: 'documents', title: 'Files', icon: FolderOpen, minRole: 'staff', component: tab(() => import('../files/ClientFilesTab')) }

/** The tabs for these switches, in order. */
export function clientFileTabsFor(switches: FilesAndMessagesSwitches): readonly ClientFileTab[] {
  if (!switches.clientFolders) return TABS
  return TABS.map((t) => (t.id === FILES.id ? FILES : t))
}

export const CLIENT_FILE_TABS: readonly ClientFileTab[] = clientFileTabsFor(currentSwitches())
