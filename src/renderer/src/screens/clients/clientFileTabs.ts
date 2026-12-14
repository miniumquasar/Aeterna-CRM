/**
 * The client file's tabs, in order. Every tab is pre-wired here; each
 * domain fills in its own tab's component, which gets the client's id:
 * overview, contacts and registers (clients), deadlines (compliance), work
 * (work), aml and issues (aml), communications and documents (comms),
 * references (references), companiesHouse and hmrc (integrations).
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { Building2, CalendarClock, FileText, FolderKanban, IdCard, Landmark, LayoutDashboard, ListTree, MessagesSquare, ShieldCheck, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import type { Role } from '@shared/domain/roles'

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

export const CLIENT_FILE_TABS: readonly ClientFileTab[] = [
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
