/**
 * The short guides on About and help: what a part of the app is for, where
 * it is, and the few things worth knowing. The full guides are docs/USER-GUIDE.md
 * and docs/ADMIN-GUIDE.md, which come with each release. Plain data, so a
 * test can check every "Open" button names a real screen.
 */
import type { RouteId } from '@renderer/navigation/routes'

export interface Guide {
  id: string
  title: string
  /** Where it is, in the sidebar's own words. */
  where: string
  /** The button that opens the screen, when there is one. */
  open?: { route: RouteId; params?: Record<string, string | number>; label: string }
  points: readonly string[]
}

export const GUIDES: readonly Guide[] = [
  {
    id: 'finding',
    title: 'Finding your way',
    where: 'The sidebar, and Go to… (Ctrl K)',
    points: [
      'The sidebar has five groups: Your day, Clients, Compliance, Money and The practice. Screens with no entry of their own (Activity, Onboarding gaps, Practice details, the Licence) open from the screens that lead to them, from the bell, and from Go to….',
      'Go to… (Ctrl K, or ⌘K on a Mac) finds a client by name, code, trading name or company number, a deadline, a task or a reference, and opens any screen by name.',
      'Every screen has its title at the top. Tab moves between controls and an outline shows where you are; Escape closes a dialog; Enter submits.'
    ]
  },
  {
    id: 'client-file',
    title: 'The client file',
    where: 'Clients → a client → Client file',
    open: { route: 'clients', label: 'Open the client list' },
    points: [
      'Everything about one client on one page, in tabs: Overview, Contacts, Registers (payroll, pensions, Self Assessment, income sources, links, other names), Deadlines, Work, AML, Communications, Documents, References, Companies House and Issues.',
      'A reference that fails its check (a UTR, a PAYE reference) is kept as you typed it and flagged under Issues. The flag closes by itself once the reference is corrected.',
      'Quick actions on the file start an email, log a call or add a task for that client.',
      'A client marked Former client, Ceased or Dissolved stays on file in full but drops out of everyday work: deadlines, risk, forecasts and reminders leave them out; what they still owe stays in Billing.'
    ]
  },
  {
    id: 'deadlines',
    title: 'Deadlines, tasks and the calendar',
    where: 'Compliance → Deadlines · Your day → Tasks, Calendar',
    open: { route: 'deadlines', label: 'Open Deadlines' },
    points: [
      'One list of open deadlines, worked out from each client’s year end, VAT quarters, payroll and Self Assessment by the statutory rules. Home, Deadlines, Calendar, Forecast and Reports all count from it, so their numbers agree.',
      'Filters: overdue, this week, this month, a quarter; by kind, by who looks after the client; filed ones under Done.',
      'Mark a deadline filed from its row or from the client file; submissions to HMRC are logged under HMRC.',
      'Tasks are grouped as overdue, due today, in the next 7 days and later. Mark one done from the list; Undo is offered for a moment.'
    ]
  },
  {
    id: 'money',
    title: 'Billing, work in progress and forecasts',
    where: 'Money → Billing, Work in progress, Forecast, Reports',
    open: { route: 'billing', label: 'Open Billing' },
    points: [
      'Invoices take their number when issued and never reuse one. Receipts settle the oldest invoices first; credit notes reduce what is owed. Drafts and cancelled invoices count for nothing.',
      'Owed shows what is outstanding, how much is overdue, and the aged buckets; the same figures appear on Home.',
      'Work in progress is unbilled time, valued at each person’s rate. Forecast looks at deadlines, work and money over the months ahead.'
    ]
  },
  {
    id: 'aml',
    title: 'AML checks and the audit log',
    where: 'Compliance → AML · The practice → Security',
    open: { route: 'aml', label: 'Open AML' },
    points: [
      'Each client has a due-diligence standing: checked, due for review, overdue, or no check yet; reviews are reminded through the bell.',
      'ID document numbers are sealed in the database and shown only when asked for.',
      'Every change to a record is kept in the audit log with who made it and the values before and after. The log is sealed, so a change made outside the app shows up on Security.'
    ]
  },
  {
    id: 'backups',
    title: 'Backups and the recovery sheet',
    where: 'The practice → Settings → Backups',
    open: { route: 'settings', params: { section: 'backups' }, label: 'Open Backups' },
    points: [
      'A backup is a verified copy of the encrypted database and every stored document. One is made automatically each day, and the newest 14 are kept.',
      'Choose a backup folder on another drive, a NAS or a USB drive: one in the app’s own folder is lost with the computer.',
      'To restore on another computer you need a backup and the recovery sheet, which holds the encryption key. Keep the sheet sealed and locked away, apart from the computer.'
    ]
  },
  {
    id: 'people',
    title: 'People, roles and signing in',
    where: 'The practice → Settings → People',
    open: { route: 'settings', params: { section: 'people' }, label: 'Open People' },
    points: [
      'Partners see and change everything, and alone can delete records the practice must keep. Managers see every client. Staff see the clients assigned to them.',
      'Invite someone with a single-use code; turn access off rather than removing a person who still has clients or past work.',
      'The app signs out after 30 minutes without use (a partner can choose another time), with a warning a minute before. Sensitive actions ask for your password again.'
    ]
  },
  {
    id: 'licence',
    title: 'The free trial and the licence',
    where: 'The practice → Settings → Licence',
    open: { route: 'licence', label: 'Open the licence' },
    points: [
      'Every new installation has a 60-day free trial with every feature. A licence covers the whole firm, on every PC, for a year.',
      'From 30 days before the end a banner reminds you. After the end there are 3 days of grace, then the app is read-only until a key is entered: everything can still be viewed, printed, exported and backed up.',
      'A renewal starts when the current licence ends, so renewing early never loses time.'
    ]
  },
  {
    id: 'keyboard',
    title: 'Keyboard, screen readers and movement',
    where: 'Every screen',
    points: [
      'Tab and Shift Tab move between controls; Space or Enter presses a button; the arrow keys move along tabs and table rows.',
      'Escape closes a dialog, and the keyboard goes back to where it was. For anything that can’t be undone, the safe answer is chosen first.',
      'Every button and field has a name a screen reader can read, and messages (saved, couldn’t be saved) are read out as they appear.',
      'Settings → Appearance: Day, Night or Auto, the colour theme, Effects (Lite for a modest PC), Reduce motion and Reduce transparency.'
    ]
  }
]

export interface Release {
  version: string
  title: string
  items: readonly string[]
}

/** What changed, newest first. Add a release at the top when the version in package.json goes up. */
export const WHATS_NEW: readonly Release[] = [
  {
    version: '5.1.0',
    title: 'HMRC, Companies House checks and a second sign-in step',
    items: [
      'The version number now carries on from the earlier AETERNA CRM, which ended at 5.0.0. This is the rebuilt app that was first released as 1.0.0.',
      'Settings → HMRC connects the practice to HMRC, so a client’s VAT and Income Tax obligations, what they owe and their returns can be brought into the client file.',
      'Settings → Companies House checks client companies against the public register and shows what has changed on each client file.',
      'Settings → Your sign-in can add a second step: a six-digit code from an authenticator app, asked for after your password.',
      'Deadlines follow the statutory rules more closely: confirmation statements run from the last made-up-to date, and the next deadline goes on the list when one is closed.'
    ]
  },
  {
    version: '1.0.0',
    title: 'The first release',
    items: [
      'AETERNA CRM, rebuilt from the ground up: clients and their registers, deadlines from the statutory rules, HMRC submissions, AML checks, tasks, billing and work in progress, communications, references and the vault, with everything kept on the practice’s own computer.',
      'Day, Night and Auto, eight colour themes and glass surfaces, with Effects, Reduce motion and Reduce transparency in Settings → Appearance.',
      'Sign-in for each person with roles, invitations and automatic sign-out; the first-run wizard sets the practice up in six steps.',
      'Daily verified backups, a recovery sheet for the encryption key, and restore on a new PC.',
      'A 60-day free trial, then a licence per firm; read-only after it ends, never locked out of the data.',
      'An installer for Windows 10 and 11 (x64) that installs just for you, with shortcuts on the desktop and in the Start menu. Uninstalling keeps the data unless you tick “Also remove my data”. New versions are full installers that upgrade in place.',
      'A menu: File, Edit, View (zoom and full screen) and Help (these guides, contacting support and the download page). On Windows it appears when you press Alt.',
      'The spelling checker works without the internet: its British English dictionary ships with the app.'
    ]
  }
]
