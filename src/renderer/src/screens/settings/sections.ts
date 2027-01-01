/**
 * Settings sections, in order. Every section is pre-wired here; a domain
 * fills in its own section's component:
 *
 *   appearance                design       AppearanceSection.tsx
 *   account, firm, people     auth         AccountSection.tsx, FirmSection.tsx, PeopleSection.tsx
 *   email                     comms        EmailSection.tsx
 *   backups                   backup       BackupsSection.tsx
 *   licence                   licence      LicenceSection.tsx
 *   notifications             insights     NotificationsSection.tsx
 *   vault                     references   VaultSection.tsx
 *   companiesHouse, assistant integrations CompaniesHouseSection.tsx, AssistantSection.tsx
 *   hmrc                      integrations HmrcSection.tsx
 *   import                    import       ImportSection.tsx
 *   clientFolders             files        ClientFoldersSection.tsx (only while the clientFolders switch is on)
 *   enquiries                 intake       EnquiriesSection.tsx (only while the enquiries switch is on)
 *   mailboxes                 messages     MailboxesSection.tsx (only while mailboxes are read)
 *   onboarding                intake       OnboardingSection.tsx (only while the onboarding switch is on)
 *   letters                   intake       LettersSection.tsx (only while the app writes letters)
 *
 * sectionsFor(switches) gives the list for a set of Phase 11 switches
 * (08 §5 and §6): today's thirteen, with Client folders, Enquiries and
 * messages, Onboarding and Proposals and letters after Backups, and Mailboxes
 * after Email, while their switches are on. SETTINGS_SECTIONS is that list for the switches the page goes by
 * (lib/switches.ts), so it is today's list while they are off.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import {
  BadgePoundSterling, Bell, Building, ClipboardCheck, DatabaseBackup, FilePen, FileSpreadsheet, FolderTree, KeyRound, Landmark, LockKeyhole, Mail, Mailbox, MailQuestion, Palette, Sparkles, UserRound, Users,
  type LucideIcon
} from 'lucide-react'
import type { Role } from '@shared/domain/roles'
import { readsMailboxes, writesLetters, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { currentSwitches } from '@renderer/lib/switches'

export type SettingsSectionId =
  | 'appearance'
  | 'account'
  | 'firm'
  | 'people'
  | 'email'
  | 'backups'
  | 'licence'
  | 'notifications'
  | 'vault'
  | 'companiesHouse'
  | 'hmrc'
  | 'assistant'
  | 'import'
  | 'clientFolders'
  | 'enquiries'
  | 'mailboxes'
  | 'onboarding'
  | 'letters'

export interface SettingsSection {
  id: SettingsSectionId
  title: string
  description: string
  icon: LucideIcon
  minRole: Role
  component: LazyExoticComponent<ComponentType>
}

/** The sections every copy has, in order. */
const SECTIONS: readonly SettingsSection[] = [
  { id: 'appearance', title: 'Appearance', description: 'Day, Night or Auto, colour theme and effects', icon: Palette, minRole: 'staff', component: lazy(() => import('./AppearanceSection')) },
  { id: 'account', title: 'Your sign-in', description: 'Your password and when you are signed out', icon: UserRound, minRole: 'staff', component: lazy(() => import('./AccountSection')) },
  { id: 'firm', title: 'Firm details', description: 'The practice’s name, address and references', icon: Building, minRole: 'staff', component: lazy(() => import('./FirmSection')) },
  { id: 'people', title: 'People', description: 'Who can sign in, invitations and sign-out time', icon: Users, minRole: 'partner', component: lazy(() => import('./PeopleSection')) },
  { id: 'email', title: 'Email', description: 'How email to clients is sent', icon: Mail, minRole: 'manager', component: lazy(() => import('./EmailSection')) },
  { id: 'backups', title: 'Backups', description: 'Automatic backups, restore and the recovery sheet', icon: DatabaseBackup, minRole: 'manager', component: lazy(() => import('./BackupsSection')) },
  { id: 'licence', title: 'Licence', description: 'The licence and its key', icon: KeyRound, minRole: 'staff', component: lazy(() => import('./LicenceSection')) },
  { id: 'notifications', title: 'Notifications', description: 'What you are told about, and how', icon: Bell, minRole: 'staff', component: lazy(() => import('./NotificationsSection')) },
  { id: 'vault', title: 'Vault', description: 'Government sign-ins, the passphrase and its sheet', icon: LockKeyhole, minRole: 'partner', component: lazy(() => import('./VaultSection')) },
  { id: 'companiesHouse', title: 'Companies House', description: 'The API key and the daily check', icon: Landmark, minRole: 'manager', component: lazy(() => import('./CompaniesHouseSection')) },
  { id: 'hmrc', title: 'HMRC', description: 'The connection to HMRC and the agent services account', icon: BadgePoundSterling, minRole: 'manager', component: lazy(() => import('./HmrcSection')) },
  { id: 'assistant', title: 'Assistant', description: 'The local assistant on this PC', icon: Sparkles, minRole: 'manager', component: lazy(() => import('./AssistantSection')) },
  { id: 'import', title: 'Import', description: 'The master workbook', icon: FileSpreadsheet, minRole: 'partner', component: lazy(() => import('./ImportSection')) }
]

/** Settings → Client folders: listed after Backups, for everyone, only while client folders are switched on. */
const CLIENT_FOLDERS: SettingsSection = {
  id: 'clientFolders',
  title: 'Client folders',
  description: 'Where client files are kept, and the scan',
  icon: FolderTree,
  minRole: 'staff',
  component: lazy(() => import('./ClientFoldersSection'))
}

/** Settings → Enquiries and messages: listed after those, for managers and partners, only while enquiries are switched on. */
const ENQUIRIES: SettingsSection = {
  id: 'enquiries',
  title: 'Enquiries and messages',
  description: 'How long they are kept, and blocked senders',
  icon: MailQuestion,
  minRole: 'manager',
  component: lazy(() => import('./EnquiriesSection'))
}

/** Settings → Onboarding: listed after those, for managers and partners, only while onboarding is switched on. */
const ONBOARDING: SettingsSection = {
  id: 'onboarding',
  title: 'Onboarding',
  description: 'The steps for a new client, and reminders',
  icon: ClipboardCheck,
  minRole: 'manager',
  component: lazy(() => import('./OnboardingSection'))
}

/** Settings → Proposals and letters: listed after those, for managers and partners, only while the app writes letters. */
const LETTERS: SettingsSection = {
  id: 'letters',
  title: 'Proposals and letters',
  description: 'Your fee table and your own wording',
  icon: FilePen,
  minRole: 'manager',
  component: lazy(() => import('./LettersSection'))
}

/** Settings → Mailboxes: listed after Email, for managers and partners, only while mailboxes are read. */
const MAILBOXES: SettingsSection = {
  id: 'mailboxes',
  title: 'Mailboxes',
  description: 'The practice’s mailboxes, read once an hour',
  icon: Mailbox,
  minRole: 'manager',
  component: lazy(() => import('./MailboxesSection'))
}

/** The sections for these switches, in order. */
export function sectionsFor(switches: FilesAndMessagesSwitches): readonly SettingsSection[] {
  const more = [...(switches.clientFolders ? [CLIENT_FOLDERS] : []), ...(switches.enquiries ? [ENQUIRIES] : []), ...(switches.onboarding ? [ONBOARDING] : []), ...(writesLetters(switches) ? [LETTERS] : [])]
  if (more.length === 0) return SECTIONS
  const email = SECTIONS.findIndex((s) => s.id === 'email') + 1
  const backups = SECTIONS.findIndex((s) => s.id === 'backups') + 1
  return [...SECTIONS.slice(0, email), ...(readsMailboxes(switches) ? [MAILBOXES] : []), ...SECTIONS.slice(email, backups), ...more, ...SECTIONS.slice(backups)]
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = sectionsFor(currentSwitches())
