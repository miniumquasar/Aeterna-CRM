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
 * works. While `onboarding` is on (block 11G, 08 §9), the intake domain's
 * Onboarding tab comes after Overview, and while the app writes letters (block
 * 11H, 08 §10) its Letters tab comes after Files. With all of them off the list
 * is the twelve tabs below, unchanged. CLIENT_FILE_TABS is that list for the switches the page goes by.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { Building2, CalendarClock, ClipboardCheck, FilePen, FileText, FolderKanban, FolderOpen, IdCard, Landmark, LayoutDashboard, ListTree, MessagesSquare, ShieldCheck, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import type { Role } from '@shared/domain/roles'
import { writesLetters, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { currentSwitches } from '@renderer/lib/switches'

export interface ClientFileTabProps {
  clientId: number
}

export type ClientFileTabId =
  | 'overview'
  | 'onboarding'
  | 'contacts'
  | 'registers'
  | 'deadlines'
  | 'work'
  | 'aml'
  | 'communications'
  | 'documents'
  | 'letters'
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

/** The Onboarding tab, after Overview, while onboarding is switched on. */
const ONBOARDING: ClientFileTab = { id: 'onboarding', title: 'Onboarding', icon: ClipboardCheck, minRole: 'staff', component: tab(() => import('../onboarding/ClientOnboardingTab')) }

/** The Letters tab, after Files, while the app writes letters. */
const LETTERS: ClientFileTab = { id: 'letters', title: 'Letters', icon: FilePen, minRole: 'staff', component: tab(() => import('../letters/ClientLettersTab')) }

/** The tabs for these switches, in order. */
export function clientFileTabsFor(switches: FilesAndMessagesSwitches): readonly ClientFileTab[] {
  if (!switches.clientFolders && !switches.onboarding) return TABS
  return TABS.flatMap((t) => {
    if (t.id === FILES.id && switches.clientFolders) return writesLetters(switches) ? [FILES, LETTERS] : [FILES]
    return t.id === 'overview' && switches.onboarding ? [t, ONBOARDING] : [t]
  })
}

export const CLIENT_FILE_TABS: readonly ClientFileTab[] = clientFileTabsFor(currentSwitches())
