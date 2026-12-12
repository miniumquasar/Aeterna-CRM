/**
 * The access matrix (GAP-SC-09): every channel in the contract classified
 * for client access, as public, no client data or client-scoped (the classes
 * are defined in tests/helpers/access.ts), and the client-scoped channels no
 * fixture proves yet held in a pending list that may only shrink.
 *
 * A channel is classified in one of two ways (P1.47a):
 *
 *  - A new client-scoped channel is classified by the proveClientScoping()
 *    table that proves it, with no entry in ACCESS. It is declared, handled
 *    and proved in one task: its contract (src/shared/contracts/<domain>.ts),
 *    its handler (src/main/ipc/<domain>.ts) and its fixture, in its domain's
 *    file under tests/main/access/.
 *  - A new public or no-client-data channel is classified in ACCESS, in the
 *    task that declares it.
 *
 * The client-scoped entries ACCESS already holds stay (P1.42), and an entry
 * that calls a proved channel public or no client data fails. A channel with
 * neither an entry nor a fixture fails. A task that retires a channel takes
 * out its entry or its fixture. The client-scoped channels P1.42 found
 * unproved waited in PENDING until P1.43 to P1.47d proved them; it has been
 * empty since P1.47d, its baseline 0, and nothing may raise the baseline
 * (docs/06_Plan.md, rule 8), so a client-scoped channel no fixture proves
 * fails, and a new one comes with its fixture.
 *
 * The HMRC API log's two channels (P8.16b) are proved at the end of this
 * file: each entry names the client the call was about, so both are
 * client-scoped, for managers and partners only, and both members of staff
 * are refused them. The log rows are written as HmrcClient writes them; the
 * save dialog is a stand-in. Made-up data only; nothing reaches HMRC.
 *
 * The Companies House watch screen's two lists (P6.12a) are proved there
 * too: each row names a client, so both are client-scoped, served to staff
 * for their own clients and to managers and partners for every client. The
 * company as last seen is written to ch_company_state as the daily check
 * writes it; nothing reaches Companies House. So is the list of clients
 * whose record differs from the register as last seen (P6.14b), from a
 * stored profile.
 *
 * So are the accounting-period channels (P7.49; 07 §36.7, OD-53 and §30.7),
 * each about one client's periods: the list is served to staff for their own
 * clients, and the preview, the save and the remove to managers and partners
 * only, both members of staff refused them. The client's periods are worked
 * out from a made-up year end and incorporation date set through the
 * channels; the change is 07 §36.7's shortened year.
 *
 * A Mac's four channels that carry no client data (P9.73h) are tested at the
 * end, through the registry: the Mac's icon for a kind of file
 * (documents.fileIcons, by extension only) and the scan inbox (its folder,
 * the scanner's own file names, and choosing the folder, a write with one
 * audit entry), for every role that may add documents, with mac-documents.ts's
 * and scan-inbox.ts's seams set to a made-up Mac; with them set to Windows,
 * and off a Mac with the computer's own, each answers unavailable before
 * anything is read.
 *
 * So are a Mac's three system channels (P9.73n): secure typing
 * (system.secureEntry, public, as the sign-in screen uses it), the
 * unsaved-changes dot (system.documentEdited) and Remove AETERNA from this
 * Mac (system.removeThisMac, a write: partners only, the password entered
 * again, a backup from the last hour, one audit entry), with system.ts's
 * Mac seam standing in for Electron, closing the database and quitting; the
 * removal deletes made-up files in a folder of its own. On Windows the first
 * two answer without calling the Mac's side, and the removal refuses before
 * anything is looked at.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { ROLES, type Role } from '@shared/domain/roles'
import { writeLease } from '@main/app/lease'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import { clearAllReauth, grantReauth } from '@main/auth/reauth'
import { setBackupPlatform } from '@main/backup/platform'
import { writeApiLog } from '@main/integrations/hmrc/api-log'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { setSystemMacSeam } from '@main/ipc/system'
import { nodeRemovalFs } from '@main/app/remove-data'
import { clearHandlers, handle } from '@main/ipc/registry'
import { getSetting } from '@main/db/settings'
import { clearJobs } from '@main/jobs'
import { NOT_ON_THIS_COMPUTER, forgetIcons, setMacDocumentsShell } from '@main/records/comms/mac-documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { SCAN_INBOX_GROUP, setScanInboxSeam } from '@main/records/comms/scan-inbox'
import { CHANNEL_ACCESS, checkClientScoping, proveClientScoping, provedChannels, provedInSource, type ChannelAccess, type ScopeFixture, type ScopeKit } from '../helpers/access'
import { actorFor, createTestDb } from '../helpers/db'
import { createTestIpc } from '../helpers/ipc'
import { fakePlatform } from './comms/helpers'

const exportsDir = mkdtempSync(join(tmpdir(), 'aeterna-access-matrix-'))
let exported = 0

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  setBackupPlatform(null)
})

afterAll(() => {
  rmSync(exportsDir, { recursive: true, force: true })
})

/**
 * The classes given by an entry, domain by domain in the contract's order
 * (src/shared/ipc/contract.ts): every public and no-client-data channel, and
 * the client-scoped channels classified before a fixture could classify them
 * (P1.42). A new client-scoped channel is classified by its fixture instead.
 */
const ACCESS = {
  // system
  'system.ping': 'public',
  'system.info': 'public',
  'system.databaseStatus': 'no client data',
  'system.openDataFolder': 'no client data',
  'system.crashReports': 'no client data',
  'system.reportRendererError': 'public',
  'data.location': 'public', // the data folder's root and kind, no client data
  'data.chooseNetworkFolder': 'public', // setup only: writes the pointer, returns a folder's path
  'system.secureEntry': 'public', // the Mac's secure typing on or off (P9.73n); the sign-in screen uses it
  'system.documentEdited': 'no client data', // the close button's unsaved dot (P9.73n)
  'system.removeThisMac': 'no client data', // the paths it removes from this Mac (P9.73n)
  // appearance
  'appearance.get': 'public',
  'appearance.set': 'public',
  // auth
  'auth.status': 'public',
  'auth.signIn': 'public',
  'auth.completePasswordChange': 'public',
  'auth.signOut': 'public',
  'auth.activity': 'no client data',
  'auth.session': 'no client data',
  'auth.reauth': 'no client data',
  'auth.checkInvite': 'public',
  'auth.acceptInvite': 'public',
  'dev.firstUser': 'public',
  'account.get': 'no client data',
  'account.changePassword': 'no client data',
  'account.setIdle': 'no client data',
  'account.secondFactor': 'no client data',
  'account.beginSecondFactor': 'no client data', // the person's own secret, shown once
  'account.confirmSecondFactor': 'no client data',
  'account.turnOffSecondFactor': 'no client data',
  'people.list': 'no client data',
  'people.directory': 'no client data',
  'people.invite': 'no client data',
  'people.renewInvite': 'no client data',
  'people.cancelInvite': 'no client data',
  'people.update': 'no client data',
  'people.setRole': 'no client data',
  'people.setAccess': 'no client data',
  'people.unlock': 'no client data',
  'people.resetPassword': 'no client data',
  'people.removalCheck': 'no client data', // how many records name the person, in words
  'people.remove': 'no client data',
  'people.setIdlePolicy': 'no client data',
  'people.turnOffSecondFactor': 'no client data',
  'firm.get': 'no client data',
  'firm.update': 'no client data',
  'setup.status': 'public',
  'setup.saveFirm': 'public',
  'setup.createFirstPartner': 'public',
  'setup.progress': 'no client data',
  'setup.finish': 'no client data',
  // licence
  'licence.status': 'public',
  'licence.keys': 'no client data',
  'licence.check': 'no client data',
  'licence.activate': 'no client data',
  'licence.chooseTrial': 'no client data',
  'licence.clipboardKey': 'no client data',
  // backup
  'backup.status': 'no client data',
  'backup.list': 'no client data',
  'backup.create': 'no client data',
  'backup.test': 'no client data',
  'backup.delete': 'no client data',
  'backup.saveSettings': 'no client data',
  'backup.chooseFolder': 'no client data',
  'backup.openFolder': 'no client data',
  'backup.restore': 'no client data',
  'backup.chooseFile': 'public',
  'backup.restoreFile': 'public',
  'backup.cancelRestore': 'no client data',
  'backup.restartToRestore': 'public',
  'recovery.status': 'no client data',
  'recovery.savePdf': 'no client data',
  'recovery.print': 'no client data',
  'unlock.status': 'public',
  'unlock.submit': 'public',
  'unlock.quit': 'public',
  // clients
  'clients.list': 'client-scoped',
  'clients.matchingIds': 'client-scoped',
  'clients.filterOptions': 'client-scoped', // clients per service, staff counting only their own
  'clients.search': 'client-scoped',
  'clients.nextCode': 'no client data', // the next free code, not a client’s
  'clients.get': 'client-scoped',
  'clients.quickAdd': 'client-scoped',
  'clients.update': 'client-scoped',
  'clients.assign': 'client-scoped',
  'clients.setStatus': 'client-scoped',
  'clients.deleteCheck': 'client-scoped',
  'clients.delete': 'client-scoped',
  'clients.reveal': 'client-scoped',
  'clients.importPreview': 'client-scoped',
  'clients.importRows': 'client-scoped',
  'clients.contacts': 'client-scoped',
  'clients.saveContact': 'client-scoped',
  'clients.removeContact': 'client-scoped',
  'clients.services': 'client-scoped',
  'clients.saveService': 'client-scoped',
  'clients.removeService': 'client-scoped',
  'clients.registers': 'client-scoped',
  'clients.savePayrollScheme': 'client-scoped',
  'clients.removePayrollScheme': 'client-scoped',
  'clients.savePayrollYear': 'client-scoped',
  'clients.removePayrollYear': 'client-scoped',
  'clients.savePension': 'client-scoped',
  'clients.removePension': 'client-scoped',
  'clients.saveSaRegistration': 'client-scoped',
  'clients.removeSaRegistration': 'client-scoped',
  'clients.saveIncomeSource': 'client-scoped',
  'clients.removeIncomeSource': 'client-scoped',
  'clients.saveLink': 'client-scoped',
  'clients.removeLink': 'client-scoped',
  'clients.saveOtherName': 'client-scoped',
  'clients.removeOtherName': 'client-scoped',
  'clients.saveMember': 'client-scoped',
  'clients.removeMember': 'client-scoped',
  // compliance
  'deadlines.list': 'client-scoped',
  'deadlines.summary': 'client-scoped',
  'deadlines.forClient': 'client-scoped',
  'deadlines.get': 'client-scoped',
  'deadlines.markFiled': 'client-scoped',
  'deadlines.markNotNeeded': 'client-scoped',
  'deadlines.reopen': 'client-scoped',
  'deadlines.assign': 'client-scoped',
  'deadlines.recheck': 'client-scoped',
  'deadlines.health': 'no client data', // totals across the practice, the same for every manager (P7.18a)
  'deadlines.sweep': 'no client data', // partners only; it answers counts across the practice (P5.15b)
  'hmrc.list': 'client-scoped',
  'hmrc.get': 'client-scoped',
  'hmrc.save': 'client-scoped',
  'hmrc.delete': 'client-scoped',
  'onboarding.gaps': 'client-scoped',
  'onboarding.forClient': 'client-scoped',
  'onboarding.mark': 'client-scoped',
  'onboarding.unmark': 'client-scoped',
  'onboarding.recheck': 'client-scoped', // tidies the marks of the clients the person may see
  // work
  'tasks.list': 'client-scoped',
  'tasks.get': 'client-scoped',
  'tasks.summary': 'client-scoped',
  'tasks.forClient': 'client-scoped',
  'tasks.save': 'client-scoped',
  'tasks.setStatus': 'client-scoped',
  'tasks.complete': 'client-scoped',
  'tasks.assign': 'client-scoped',
  'tasks.delete': 'client-scoped',
  'wip.list': 'client-scoped',
  'wip.get': 'client-scoped',
  'wip.summary': 'client-scoped',
  'wip.save': 'client-scoped',
  'wip.setBillable': 'client-scoped',
  'wip.delete': 'client-scoped',
  'wip.bill': 'client-scoped',
  'invoices.list': 'client-scoped',
  'invoices.get': 'client-scoped',
  'invoices.save': 'client-scoped',
  'invoices.issue': 'client-scoped',
  'invoices.markPaid': 'client-scoped',
  'invoices.reopen': 'client-scoped',
  'invoices.cancel': 'client-scoped',
  'invoices.delete': 'client-scoped',
  'invoices.savePdf': 'client-scoped',
  'invoices.print': 'client-scoped',
  'receipts.list': 'client-scoped',
  'receipts.get': 'client-scoped',
  'receipts.save': 'client-scoped',
  'receipts.delete': 'client-scoped',
  'billing.summary': 'client-scoped',
  'billing.owedByClient': 'client-scoped',
  'billing.settings': 'no client data',
  'billing.saveSettings': 'no client data',
  'work.forClient': 'client-scoped',
  // aml
  'aml.list': 'client-scoped',
  'aml.summary': 'client-scoped',
  'aml.forClient': 'client-scoped',
  'aml.get': 'client-scoped',
  'aml.save': 'client-scoped',
  'aml.delete': 'client-scoped',
  'aml.reveal': 'client-scoped',
  'issues.list': 'client-scoped',
  'issues.summary': 'client-scoped',
  'issues.get': 'client-scoped',
  'issues.setStatus': 'client-scoped',
  'issues.setNote': 'client-scoped',
  'audit.list': 'client-scoped',
  'audit.check': 'no client data', // the chain’s integrity: totals and a fingerprint
  'audit.exportCsv': 'client-scoped',
  // comms
  'comms.conversations': 'client-scoped',
  'comms.timeline': 'client-scoped',
  'comms.get': 'client-scoped',
  'comms.summary': 'client-scoped',
  'comms.log': 'client-scoped',
  'comms.update': 'client-scoped',
  'comms.setFollowUp': 'client-scoped',
  'comms.completeFollowUp': 'client-scoped',
  'comms.delete': 'client-scoped',
  'email.status': 'no client data',
  'email.send': 'client-scoped',
  'email.settings': 'no client data',
  'email.saveSettings': 'no client data',
  'email.sendTest': 'no client data',
  'email.microsoftSignIn': 'no client data',
  'email.microsoftSignOut': 'no client data',
  'whatsapp.open': 'client-scoped',
  'templates.list': 'no client data',
  'templates.get': 'no client data',
  'templates.save': 'no client data',
  'templates.delete': 'no client data',
  'templates.reset': 'no client data',
  'templates.merge': 'client-scoped',
  'templates.suggest': 'client-scoped',
  'documents.list': 'client-scoped',
  'documents.add': 'client-scoped',
  'documents.open': 'client-scoped',
  'documents.showInFolder': 'client-scoped',
  'documents.openFolder': 'client-scoped',
  'documents.update': 'client-scoped',
  'documents.delete': 'client-scoped',
  'documents.fileIcons': 'no client data', // a kind of file's icon, by its extension alone (P9.73h)
  'scanInbox.get': 'no client data', // the scanner's folder on this Mac
  'scanInbox.list': 'no client data', // the scanner's own file names, sizes and ages, tied to no client
  'scanInbox.chooseFolder': 'no client data',
  // references
  'practice.overview': 'client-scoped', // lists clients’ authorisations still waiting
  'practice.saveIdentifier': 'no client data',
  'practice.removeIdentifier': 'no client data',
  'references.forClient': 'client-scoped',
  'references.saveIdentifier': 'client-scoped',
  'references.removeIdentifier': 'client-scoped',
  'references.saveAuthorisation': 'client-scoped',
  'references.removeAuthorisation': 'client-scoped',
  'references.setAuthorisationCode': 'client-scoped',
  'references.revealAuthorisationCode': 'client-scoped',
  'references.lookup': 'client-scoped',
  'vault.status': 'no client data', // totals across the practice
  'vault.setUp': 'no client data',
  'vault.unlock': 'no client data',
  'vault.lock': 'no client data',
  'vault.setGovernmentSignIn': 'no client data',
  'vault.changePassphrase': 'no client data',
  'vault.printSheet': 'no client data',
  'vault.saveSheetPdf': 'no client data',
  'vault.recordConsent': 'client-scoped',
  'vault.recordConsents': 'client-scoped',
  'vault.withdrawConsent': 'client-scoped',
  'vault.saveLogin': 'client-scoped', // a client’s login, or the practice’s own
  'vault.removeLogin': 'client-scoped',
  'vault.removeSecret': 'client-scoped',
  'vault.reveal': 'client-scoped',
  // import
  'import.status': 'no client data', // the batches and totals across the practice
  'import.chooseFile': 'no client data',
  'import.preview': 'client-scoped',
  'import.commit': 'client-scoped',
  'import.undo': 'client-scoped',
  'import.saveReport': 'client-scoped',
  'import.previewPasswords': 'client-scoped',
  'import.loadPasswords': 'client-scoped',
  'import.heldSummary': 'no client data', // partners only; a held row belongs to no client until it is attached (P5.16a)
  'import.heldList': 'no client data', // partners only; masked values of rows no client holds yet (P5.16a)
  'import.revealHeld': 'no client data', // partners only, after a recent password; one row no client holds yet, in clear (P5.17a)
  'import.discardHeld': 'no client data', // partners only; deletes the values of rows no client holds yet (P5.19a)
  'data.catalogue': 'client-scoped', // counts the rows each person may see
  'data.rows': 'client-scoped',
  // insights
  'home.summary': 'client-scoped',
  'activity.day': 'client-scoped',
  'activity.health': 'client-scoped', // carries the person’s notification counts (GAP-SC-14)
  'notifications.list': 'client-scoped',
  'notifications.count': 'client-scoped', // a notification can be about a client (GAP-SC-14)
  'notifications.refresh': 'client-scoped',
  'notifications.markRead': 'client-scoped', // a notification can be about a client (GAP-SC-14)
  'notifications.markDone': 'client-scoped',
  'notifications.reopen': 'client-scoped',
  'notifications.settings': 'no client data',
  'notifications.saveSettings': 'no client data',
  'calendar.range': 'client-scoped',
  // analytics
  'risk.report': 'client-scoped',
  'risk.exportCsv': 'client-scoped',
  'forecast.get': 'client-scoped',
  'reports.practice': 'client-scoped',
  'reports.exportPdf': 'client-scoped',
  'security.overview': 'no client data', // tiles and totals across the practice
  'security.signIns': 'no client data',
  // integrations
  'companiesHouse.settings': 'no client data',
  'companiesHouse.saveSettings': 'no client data',
  'companiesHouse.testKey': 'no client data',
  'companiesHouse.status': 'no client data', // the watch’s totals
  'companiesHouse.checkNow': 'no client data', // starts the practice-wide check; answers totals
  'companiesHouse.search': 'client-scoped', // names the client holding a company number
  'companiesHouse.company': 'client-scoped', // names the client holding the company number
  'companiesHouse.changes': 'client-scoped',
  'companiesHouse.forClient': 'client-scoped',
  'companiesHouse.preview': 'client-scoped',
  'companiesHouse.applyToClient': 'client-scoped',
  'assistant.status': 'no client data',
  'assistant.settings': 'no client data',
  'assistant.saveSettings': 'no client data',
  'assistant.pullModel': 'no client data',
  'assistant.cancelPull': 'no client data',
  'assistant.chat': 'client-scoped', // a conversation can be about a client
  'assistant.conversations': 'client-scoped',
  'assistant.conversation': 'client-scoped',
  'assistant.deleteConversation': 'client-scoped',
  'assistant.briefing': 'client-scoped',
  // HMRC: the practice's own connection, settings and diagnostics (P8.14)
  'hmrcConnection.settings': 'no client data',
  'hmrcConnection.saveSettings': 'no client data',
  'hmrcConnection.enterLicenceSecret': 'no client data', // the practice's HMRC application secret
  'hmrcConnection.status': 'no client data',
  'hmrcConnection.connect': 'no client data',
  'hmrcConnection.disconnect': 'no client data',
  'hmrcConnection.testConnection': 'no client data', // Hello World, tied to no client
  'hmrcConnection.testHeaders': 'no client data',
  'hmrcConnection.diagnostics': 'no client data', // totals and deprecations across the practice
  // HMRC's sandbox tools (P8.18a): dummy test users, sandbox requests and a scenario, never a client's record
  'hmrcSandbox.services': 'no client data',
  'hmrcSandbox.createTestUser': 'no client data',
  'hmrcSandbox.answerInvitation': 'no client data',
  'hmrcSandbox.scenario': 'no client data',
  'hmrcSandbox.setScenario': 'no client data',
} as const satisfies Partial<Record<Channel, ChannelAccess>>

/**
 * The client-scoped channels no fixture proves yet, by the task that is to
 * prove them. Empty since P1.47d: every client-scoped channel is proved, so a
 * new one comes with its fixture. It may only shrink.
 */
const PENDING: readonly Channel[] = []

/** PENDING's length. Lower it in the commit that shortens the list; never raise it. */
const PENDING_BASELINE = 0

/** What the matrix checks: the contract's channels, the entries in ACCESS, what the fixtures prove, and the pending list. */
interface Matrix {
  /** Every channel in the contract, with its flags (`auth: 'public'` when it works signed out). */
  readonly contract: Readonly<Record<string, { readonly auth?: 'public' }>>
  /** The classes given by an entry (ACCESS). */
  readonly listed: Readonly<Partial<Record<string, ChannelAccess>>>
  /** The channels a proveClientScoping() table proves, with the files that prove them (provedChannels()). */
  readonly proved: ReadonlyMap<string, readonly string[]>
  /** The client-scoped channels no fixture proves yet (PENDING). */
  readonly pending: readonly string[]
  /** PENDING's length (PENDING_BASELINE), lowered as it shrinks. */
  readonly baseline: number
}

/** A channel's class: its entry in ACCESS, or client-scoped when a proveClientScoping() table proves it. */
const classOf = (m: Matrix, channel: string): ChannelAccess | undefined => m.listed[channel] ?? (m.proved.has(channel) ? 'client-scoped' : undefined)

const inContract = (m: Matrix, name: string): boolean => Object.prototype.hasOwnProperty.call(m.contract, name)

/** What a channel with neither an entry nor a fixture is told. */
const UNCLASSIFIED =
  'classify these channels: prove a client-scoped one with a proveClientScoping() fixture in its domain’s file under tests/main/access/, or list a public or no-client-data one in ACCESS'

/** Every channel in the contract has a class, from an entry or a fixture, and neither names a channel the contract doesn't hold. */
function checkClassified(m: Matrix): void {
  expect(Object.keys(m.contract).filter((c) => classOf(m, c) === undefined), UNCLASSIFIED).toEqual([])
  expect(Object.keys(m.listed).filter((c) => !inContract(m, c)), 'these are no longer in the contract: take them out of ACCESS').toEqual([])
  const gone = [...m.proved].filter(([c]) => !inContract(m, c)).map(([c, files]) => `${c} (${files.join(', ')})`)
  expect(gone, 'these are proved but no longer in the contract: take their fixtures out').toEqual([])
  for (const [channel, kind] of Object.entries(m.listed)) expect(CHANNEL_ACCESS, channel).toContain(kind)
}

/** A channel is public exactly when the contract says it works signed out. */
function checkPublic(m: Matrix): void {
  for (const [c, flags] of Object.entries(m.contract)) {
    expect(classOf(m, c) === 'public', `${c} is ${flags.auth === 'public' ? '' : 'not '}public in the contract`).toBe(flags.auth === 'public')
  }
}

/** A proved channel's entry, where it has one, calls it client-scoped. */
function checkProvedScoped(m: Matrix): void {
  for (const [channel, files] of m.proved) {
    const kind = m.listed[channel]
    if (kind === undefined) continue
    expect(kind, `${channel} is proved in ${files.join(', ')}, so it is client-scoped: call it so in ACCESS, or take its entry out`).toBe('client-scoped')
  }
}

/** Every client-scoped channel is proved by a fixture or waits in the pending list, which only shrinks. */
function checkPending(m: Matrix): void {
  const scoped = Object.keys(m.contract).filter((c) => classOf(m, c) === 'client-scoped')
  expect(m.pending.filter((c, i) => m.pending.indexOf(c) !== i), 'listed in PENDING twice').toEqual([])
  expect(m.pending.filter((c) => classOf(m, c) !== 'client-scoped'), 'in PENDING but not client-scoped').toEqual([])
  expect(m.pending.filter((c) => m.proved.has(c)), 'proved now: take these out of PENDING').toEqual([])
  expect(scoped.filter((c) => !m.pending.includes(c) && !m.proved.has(c)), 'client-scoped with no fixture: prove these with proveClientScoping()').toEqual([])
  expect(m.pending.length, 'lower PENDING_BASELINE as PENDING shrinks; never raise it').toBe(m.baseline)
}

/** The app's matrix: the contract, ACCESS, the fixtures in the tests and PENDING. */
const theMatrix = (): Matrix => ({ contract: CHANNELS, listed: ACCESS, proved: provedChannels(), pending: PENDING, baseline: PENDING_BASELINE })

describe('the access matrix', () => {
  it('classifies every channel in the contract, by an entry in ACCESS or a fixture, and nothing else', () => {
    checkClassified(theMatrix())
  })

  it('calls a channel public exactly when it works signed out', () => {
    checkPublic(theMatrix())
  })

  it('holds every client-scoped channel no fixture proves in a pending list that only shrinks', () => {
    checkPending(theMatrix())
  })

  it('proves only client-scoped channels', () => {
    checkProvedScoped(theMatrix())
  })
})

describe('classifying a channel', () => {
  const FILE = 'main/access/stand-ins.test.ts'
  /**
   * Stand-ins for the contract, ACCESS, the fixtures and PENDING, with
   * channels the contract doesn't hold: a public one, a no-client-data one,
   * a client-scoped one listed and proved, one proved but not listed, and
   * one listed and waiting.
   */
  const standIns = (changes: Partial<Matrix> = {}): Matrix => ({
    contract: { 'stand.ping': { auth: 'public' }, 'stand.settings': {}, 'stand.listed': {}, 'stand.proved': {}, 'stand.waiting': {} },
    listed: { 'stand.ping': 'public', 'stand.settings': 'no client data', 'stand.listed': 'client-scoped', 'stand.waiting': 'client-scoped' },
    proved: new Map([
      ['stand.listed', [FILE]],
      ['stand.proved', [FILE]]
    ]),
    pending: ['stand.waiting'],
    baseline: 1,
    ...changes
  })
  const checkAll = (m: Matrix): void => {
    checkClassified(m)
    checkPublic(m)
    checkPending(m)
    checkProvedScoped(m)
  }
  /** The assertion a check fails on: its message, and what it found (which the message shortens). */
  const failure = (check: () => void): { message: string; actual: unknown } => {
    try {
      check()
    } catch (error) {
      const { message, actual } = error as { message: string; actual: unknown }
      return { message, actual }
    }
    throw new Error('the check passed')
  }

  it('classifies a channel its fixture proves as client-scoped, with no entry in ACCESS', () => {
    const m = standIns()
    expect(classOf(m, 'stand.proved')).toBe('client-scoped')
    checkAll(m)
  })

  it('classifies the other channels by their entries, a client-scoped entry for a proved channel among them', () => {
    const m = standIns()
    expect(['stand.ping', 'stand.settings', 'stand.listed', 'stand.waiting'].map((c) => classOf(m, c))).toEqual(['public', 'no client data', 'client-scoped', 'client-scoped'])
  })

  it('fails a channel with neither an entry nor a fixture, naming both ways to classify it', () => {
    const m = standIns({ proved: new Map([['stand.listed', [FILE]]]) })
    expect(classOf(m, 'stand.proved')).toBeUndefined()
    expect(failure(() => checkClassified(m))).toEqual({ message: expect.stringContaining(UNCLASSIFIED), actual: ['stand.proved'] })
  })

  it('fails an entry that calls a proved channel public or no client data', () => {
    for (const kind of ['public', 'no client data'] as const) {
      const m = standIns({ listed: { ...standIns().listed, 'stand.proved': kind } })
      expect(() => checkProvedScoped(m), kind).toThrow(`stand.proved is proved in ${FILE}, so it is client-scoped`)
    }
  })

  it('fails a proved channel the contract says works signed out', () => {
    const m = standIns({ contract: { ...standIns().contract, 'stand.proved': { auth: 'public' } } })
    expect(() => checkPublic(m)).toThrow('stand.proved is public in the contract')
  })

  it('fails a fixture for a channel the contract no longer holds', () => {
    const m = standIns({ proved: new Map([...standIns().proved, ['stand.retired', [FILE]]]) })
    expect(failure(() => checkClassified(m))).toEqual({
      message: expect.stringContaining('proved but no longer in the contract: take their fixtures out'),
      actual: [`stand.retired (${FILE})`]
    })
  })

  it('still asks for a fixture for a client-scoped entry that isn’t pending', () => {
    const m = standIns({ pending: [], baseline: 0 })
    expect(failure(() => checkPending(m))).toEqual({ message: expect.stringContaining('client-scoped with no fixture: prove these'), actual: ['stand.waiting'] })
  })
})

describe('the scoping check', () => {
  const get: ScopeFixture<'clients.get'> = { arrange: (k) => ({ id: k.clientId }), shows: 'refused' }
  const list: ScopeFixture<'clients.list'> = { arrange: () => ({}), shows: (page, k) => page.rows.some((r) => r.id === k.clientId) }
  /** Handlers that serve whoever is signed in, whatever is assigned to them. */
  const leaky = (): void => {
    clearHandlers()
    handle('clients.get', (req, ctx) => {
      ctx.requireActor()
      return ctx.db.prepare('SELECT id, name FROM clients WHERE id = ?').get(req.id) as never
    })
    handle('clients.list', (_req, ctx) => {
      ctx.requireActor()
      return { rows: ctx.db.prepare('SELECT id, name FROM clients').all() } as never
    })
  }

  it('passes channels that keep a member of staff to the clients assigned to them', async () => {
    await checkClientScoping('clients.get', get)
    await checkClientScoping('clients.list', list)
  })

  it('fails a channel that serves the outsider a client that isn’t theirs', async () => {
    await expect(checkClientScoping('clients.get', get, { register: leaky })).rejects.toThrow('clients.get served Olly Outsider')
    await expect(checkClientScoping('clients.list', list, { register: leaky })).rejects.toThrow('clients.list showed Olly Outsider')
  })

  it('fails a fixture that proves nothing, and a role the channel doesn’t serve getting an answer', async () => {
    await expect(checkClientScoping('clients.get', { arrange: () => ({ id: 9999 }), shows: 'refused' })).rejects.toThrow('clients.get refused a staff, who may use it: not_found')
    await expect(checkClientScoping('clients.list', { ...list, shows: () => false })).rejects.toThrow('left the client out of a staff’s answer')
    await expect(checkClientScoping('clients.get', { ...get, minRole: 'manager' })).rejects.toThrow('clients.get serves a manager and above, but a staff got an answer')
  })

  it('reads which channels a test file proves from its source', () => {
    const table = "proveClientScoping({ 'clients.get': { arrange: (k) => ({ id: k.clientId }), shows: 'refused' }, 'clients.list': fixture })"
    expect(provedInSource(table)).toEqual(['clients.get', 'clients.list'])
    expect(provedInSource(`describe('x', () => { ${table} })`, 'nested.test.tsx')).toEqual(['clients.get', 'clients.list'])
    expect(provedInSource("// proveClientScoping({ 'clients.get': … }) in a comment proves nothing")).toEqual([])
    expect(() => provedInSource('proveClientScoping(table)')).toThrow('inline')
    expect(() => provedInSource('proveClientScoping({ ...table })')).toThrow('quoted name')
  })
})

// ── The HMRC API log (P8.16b) ────────────────────────────────────────────────

/** One attempt about the client under test, as HmrcClient logs a background sync's call. */
function logCall(k: ScopeKit): void {
  writeApiLog(k.db, {
    environment: 'sandbox',
    requestedAt: new Date(k.now().getTime() - 60_000),
    clientId: k.clientId,
    api: 'vat',
    apiVersion: '1.0',
    method: 'GET',
    pathTemplate: '/organisations/vat/{vrn}/obligations',
    status: 200,
    durationMs: 120,
    attempt: 1,
    connectionMethod: 'BATCH_PROCESS_DIRECT'
  })
}

const clientName = (k: ScopeKit): string => (k.db.prepare('SELECT name FROM clients WHERE id = ?').get(k.clientId) as { name: string }).name

proveClientScoping({
  'hmrcApiLog.list': {
    arrange: (k) => {
      logCall(k)
      return {}
    },
    shows: (page, k) => page.entries.some((e) => e.client?.id === k.clientId),
    minRole: 'manager'
  },
  // The answer says where the file went; the file shows the client's entries.
  'hmrcApiLog.export': {
    arrange: (k) => {
      logCall(k)
      const path = join(exportsDir, `hmrc-api-log-${++exported}.csv`)
      setBackupPlatform({
        chooseFolder: async () => null,
        chooseBackupFile: async () => null,
        chooseSavePath: async () => path,
        openPath: async () => '',
        renderPdf: async () => Buffer.alloc(0),
        printHtml: async () => false,
        notify: () => undefined,
        relaunch: () => undefined
      })
      return {}
    },
    shows: (r, k) => r.saved && r.path !== null && readFileSync(r.path, 'utf8').includes(clientName(k)),
    minRole: 'manager'
  }
})

// ── The Companies House watch's lists (P6.12a) ──────────────────────────────

/** The client given a made-up company number, and that company as the daily check last saw it. */
function lastSeen(k: ScopeKit, number: string, seen: { status: string | null; accountsOverdue: 0 | 1 | null; problem: string | null }): void {
  k.db.prepare('UPDATE clients SET company_number = ? WHERE id = ?').run(number, k.clientId)
  k.db
    .prepare('INSERT OR REPLACE INTO ch_company_state (company_number, company_name, status, accounts_overdue, checked_at, problem) VALUES (?, ?, ?, ?, ?, ?)')
    .run(number, 'MADE-UP TRADING LTD', seen.status, seen.accountsOverdue, k.now().toISOString(), seen.problem)
}

proveClientScoping({
  'companiesHouse.flagged': {
    arrange: (k) => {
      lastSeen(k, '01234567', { status: 'active', accountsOverdue: 1, problem: null })
      return {}
    },
    shows: (rows, k) => rows.some((r) => r.client.id === k.clientId)
  },
  'companiesHouse.notFoundList': {
    arrange: (k) => {
      lastSeen(k, '09876543', { status: null, accountsOverdue: null, problem: 'Not found at Companies House' })
      return undefined
    },
    shows: (rows, k) => rows.some((r) => r.client.id === k.clientId)
  }
})

// ── The clients that differ from the register (P6.14b) ──────────────────────

proveClientScoping({
  'companiesHouse.differing': {
    arrange: (k) => {
      // The record holds no year end; the stored profile gives one, so the client differs.
      const profile = { company_number: '01234567', company_name: 'MADE-UP TRADING LTD', company_status: 'active', accounts: { accounting_reference_date: { day: '31', month: '03' } } }
      k.db.prepare('UPDATE clients SET company_number = ?, year_end_month = NULL, year_end_day = NULL WHERE id = ?').run('01234567', k.clientId)
      k.db.prepare('INSERT OR REPLACE INTO ch_company_state (company_number, company_name, status, checked_at, problem, profile_json) VALUES (?, ?, ?, ?, NULL, ?)').run('01234567', 'MADE-UP TRADING LTD', 'active', k.now().toISOString(), JSON.stringify(profile))
      return undefined
    },
    shows: (rows, k) => rows.some((r) => r.client.id === k.clientId)
  }
})

// ── The accounting periods (P7.49) ──────────────────────────────────────────

/** The client's year end, 31 March, and incorporation, 2 Jun 2014, with the accounts service, set by a partner: its periods are worked out from them. */
async function periodFacts(k: ScopeKit): Promise<void> {
  k.signInAs('partner')
  await k.ipc.ok('clients.update', { id: k.clientId, values: { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' } })
  await k.ipc.ok('clients.saveService', { clientId: k.clientId, values: { service: 'accounts', frequency: 'annual' } })
}

/** The year to 31 Mar 2027 shortened to 31 Dec 2026 by an AA01 given on 20 Oct 2026, the year end moving to 31 December from now on (07 §36.7). */
const shortenedYear = (k: ScopeKit) =>
  ({
    clientId: k.clientId,
    startsOn: '2026-04-01',
    endsOn: '2026-12-31',
    change: 'shortened',
    noticeOn: '2026-10-20',
    yearEnd: { month: 12, day: 31 },
    reason: 'Made-up reason: the directors moved the year end to 31 December'
  }) as const

proveClientScoping({
  'accountingPeriods.list': {
    arrange: async (k) => {
      await periodFacts(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  // Changing the period, and seeing what it would do: managers and partners only.
  'accountingPeriods.preview': {
    arrange: async (k) => {
      await periodFacts(k)
      return shortenedYear(k)
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'accountingPeriods.save': {
    arrange: async (k) => {
      await periodFacts(k)
      return shortenedYear(k)
    },
    shows: 'refused',
    minRole: 'manager'
  },
  // The shortened year recorded by a partner: the caller removes it.
  'accountingPeriods.remove': {
    arrange: async (k) => {
      await periodFacts(k)
      return { id: (await k.ipc.ok('accountingPeriods.save', shortenedYear(k))).periodId }
    },
    shows: 'refused',
    minRole: 'manager'
  }
})

describe('a Mac’s channels with no client data (P9.73h)', () => {
  const MAC_ONLY = ['documents.fileIcons', 'scanInbox.get', 'scanInbox.list', 'scanInbox.chooseFolder'] as const

  afterEach(() => {
    setMacDocumentsShell(null)
    forgetIcons()
    setScanInboxSeam(null)
    setCommsPlatform(null)
  })

  /**
   * A practice on a made-up computer of `platform`, through the registry: a
   * data folder and a scan inbox folder beside it, the Mac's icons (each an
   * extension's made-up data URL) and its folder panel (choosing the scan
   * inbox) as stand-ins that record what they are asked.
   */
  function computer(platform: NodeJS.Platform, options: { readOnly?: boolean } = {}) {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: options.readOnly })
    const root = realpathSync(mkdtempSync(join(exportsDir, 'mac-')))
    setDataPaths(dataPathsFor(join(root, 'data')))
    const scans = join(root, 'Scans')
    mkdirSync(scans)
    const asked: string[] = []
    setMacDocumentsShell(
      {
        fileIcon: async (path) => {
          asked.push(`icon ${path}`)
          return { isEmpty: () => false, toDataURL: () => `data:image/png;base64,${path.slice(2)}` }
        },
        sender: async () => null
      },
      platform
    )
    setScanInboxSeam({ platform, user: 'made-up-mac-user', probe: { platform: 'darwin', home: join(root, 'home'), env: {}, realPath: () => null, readText: () => null, registryRoots: () => [] } })
    const panel = fakePlatform()
    panel.chooseFolder = async (title) => {
      asked.push(`panel ${title}`)
      return scans
    }
    const saved = () => getSetting<{ folder: string }>(db, SCAN_INBOX_GROUP, 'made-up-mac-user') ?? null
    return { db, ipc, scans, asked, saved }
  }

  it('declares the folder choice a write, so the read-only gate and the audit check apply, and the three others reads', () => {
    expect(MAC_ONLY.map((c) => CHANNELS[c].kind)).toEqual(['read', 'read', 'read', 'write'])
  })

  it('serves every role that may add documents on a Mac: icons by extension, the scan inbox folder chosen with one audit entry, and the scanner’s own files', async () => {
    for (const role of ROLES as readonly Role[]) {
      forgetIcons()
      const m = computer('darwin')
      m.ipc.signInAs(role)
      expect(await m.ipc.ok('documents.fileIcons', { exts: ['pdf', '.PNG', 'pdf'] })).toEqual({ pdf: 'data:image/png;base64,pdf', png: 'data:image/png;base64,png' })
      expect(await m.ipc.ok('scanInbox.get', undefined)).toEqual({ folder: null, syncedBy: null, warning: null })
      expect(await m.ipc.ok('scanInbox.list', undefined)).toEqual([])
      const audited = m.ipc.auditCount()
      expect(await m.ipc.ok('scanInbox.chooseFolder', undefined)).toEqual({ folder: m.scans, syncedBy: null, warning: null, cancelled: false })
      expect({ audit: m.ipc.auditCount() - audited, saved: m.saved() }).toEqual({ audit: 1, saved: { folder: m.scans } })
      writeFileSync(join(m.scans, 'Scan 0001.pdf'), 'Made-up scanned pages')
      writeFileSync(join(m.scans, 'notes.txt'), 'Not a scan')
      expect((await m.ipc.ok('scanInbox.list', undefined)).map((s) => ({ name: s.name, sizeBytes: s.sizeBytes }))).toEqual([{ name: 'Scan 0001.pdf', sizeBytes: 21 }])
      // Icons are kept for the run: each kind is asked of the Mac once.
      expect(m.asked).toEqual(['icon x.pdf', 'icon x.png', 'panel Choose the folder your scanner saves into'])
    }
  })

  it('serves up to 50 kinds of file in one icons request and refuses 51, after asking the Mac for the first one only (P9.73y)', async () => {
    const kinds = (n: number): string[] => Array.from({ length: n }, (_, i) => `k${i}`)
    const m = computer('darwin')
    m.ipc.signInAs('staff')
    const r = await m.ipc.call('documents.fileIcons', { exts: kinds(51) })
    expect(r.ok ? 'served' : { code: r.error.code, field: r.error.field }).toEqual({ code: 'invalid', field: 'exts' })
    // The first kind is looked up before the limit, so off a Mac the answer is unavailable before anything is read.
    expect(m.asked).toEqual(['icon x.k0'])
    forgetIcons()
    m.asked.length = 0
    expect(Object.keys(await m.ipc.ok('documents.fileIcons', { exts: kinds(50) }))).toEqual(kinds(50))
    // Icons are kept for the run, so the first kind's early lookup serves it in the loop too.
    expect(m.asked).toEqual(kinds(50).map((k) => `icon x.${k}`))
  })

  it('refuses choosing the folder under a read-only licence, saving nothing, and still answers the reads', async () => {
    const m = computer('darwin', { readOnly: true })
    m.ipc.signInAs('partner')
    const r = await m.ipc.call('scanInbox.chooseFolder', undefined)
    expect(r.ok ? 'served' : r.error.code).toBe('read_only')
    expect({ asked: m.asked, saved: m.saved() }).toEqual({ asked: [], saved: null })
    expect(await m.ipc.ok('scanInbox.get', undefined)).toEqual({ folder: null, syncedBy: null, warning: null })
  })

  it('answers unavailable on Windows before anything is read, and off a Mac with the computer’s own platform', async () => {
    const onWindows = async (m: ReturnType<typeof computer>): Promise<string[]> => {
      const answers: string[] = []
      for (const [channel, req] of [
        ['documents.fileIcons', { exts: ['pdf'] }],
        ['documents.fileIcons', { exts: [] }],
        ['documents.fileIcons', { exts: ['../x'] }],
        ['scanInbox.get', undefined],
        ['scanInbox.list', undefined],
        ['scanInbox.chooseFolder', undefined]
      ] as const) {
        const r = await m.ipc.call(channel, req as never)
        answers.push(r.ok ? 'served' : `${r.error.code}: ${r.error.message}`)
      }
      return answers
    }
    const unavailable = `unavailable: ${NOT_ON_THIS_COMPUTER}`
    const m = computer('win32')
    m.ipc.signInAs('partner')
    // A scan waits in the folder beside the data folder; nothing of it is read, and no folder is saved.
    writeFileSync(join(m.scans, 'Scan 0001.pdf'), 'Made-up scanned pages')
    const audited = m.ipc.auditCount()
    expect(await onWindows(m)).toEqual(Array.from({ length: 6 }, () => unavailable))
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      setScanInboxSeam(null)
      expect(await onWindows(m)).toEqual(Array.from({ length: 6 }, () => unavailable))
    }
    expect({ asked: m.asked, saved: m.saved(), audit: m.ipc.auditCount() - audited }).toEqual({ asked: [], saved: null, audit: 0 })
  })
})

describe('a Mac’s system channels (P9.73n)', () => {
  afterEach(() => {
    setSystemMacSeam(null)
    clearAllReauth()
  })

  /**
   * A practice on a made-up computer of `platform`, through the registry: a
   * data folder with its backups folder inside, made-up files where the app
   * keeps them, and the Mac's side as stand-ins that record what they are
   * asked. The removal runs only when `runLater()` is called.
   */
  function computer(platform: NodeJS.Platform, options: { readOnly?: boolean; now?: () => Date } = {}) {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: options.readOnly, now: options.now })
    const root = realpathSync(mkdtempSync(join(exportsDir, 'remove-')))
    const data = join(root, 'data')
    const home = join(root, 'home')
    const userData = join(home, 'Library', 'Application Support', 'AETERNA CRM')
    for (const dir of [join(data, 'backups'), join(data, 'logs'), join(data, 'documents'), userData]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(data, 'aeterna.db'), 'made-up database')
    writeFileSync(join(data, 'backups', 'made-up.aeb'), 'made-up backup')
    writeFileSync(join(data, 'logs', 'app.log'), 'made-up log')
    writeFileSync(join(userData, 'Cookies'), 'made-up profile')
    writeFileSync(join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm'), 'made-up licence copy')
    setDataPaths(dataPathsFor(data))
    const asked: string[] = []
    let pending: (() => void) | null = null
    const pageGone = new Map<number, () => void>()
    setSystemMacSeam({
      platform,
      setSecureEntry: async (sender, on) => void asked.push(`secure ${sender} ${on}`),
      setDocumentEdited: async (sender, edited) => void asked.push(`edited ${sender} ${edited}`),
      whenPageGoes: async (sender, run) => void pageGone.set(sender, run),
      where: async () => {
        asked.push('where')
        return { home, userData }
      },
      fs: nodeRemovalFs,
      closeDatabase: () => void asked.push('close'),
      quit: () => void asked.push('quit'),
      later: (run) => {
        pending = run
      }
    })
    const backupAt = (at: Date): void => {
      db.prepare("INSERT INTO backups (file_name, file_path, folder, kind, bytes, key_fingerprint, app_version, created_at, updated_at) VALUES ('made-up.aeb', ?, ?, 'manual', 1, 'ABCD-EF01', '5.1.0', ?, ?)").run(join(data, 'backups', `made-up-${at.getTime()}.aeb`), join(data, 'backups'), at.toISOString(), at.toISOString())
    }
    /** Signs in as `role`, having just entered the password again when `reauth` is set. */
    const signIn = (role: Role, reauth: boolean): void => {
      const sessionId = createSession(db, actorFor(role).id)
      bindSession(ipc.senderId, sessionId)
      if (reauth) grantReauth(sessionId)
    }
    const runLater = async (): Promise<void> => {
      const run = pending
      pending = null
      run?.()
      await new Promise((r) => setTimeout(r, 50))
    }
    /** The window's page crashed or loaded again, as Electron would say (P9.73ab). */
    const pageGoes = (): void => pageGone.get(ipc.senderId)?.()
    return { db, ipc, root, data, home, userData, asked, backupAt, signIn, runLater, hasLater: () => pending !== null, pageGoes }
  }

  const refusal = async (m: ReturnType<typeof computer>): Promise<string> => {
    const r = await m.ipc.call('system.removeThisMac', undefined)
    return r.ok ? 'served' : `${r.error.code}${r.error.field ? ` (${r.error.field})` : ''}`
  }

  it('declares the removal a write, so the read-only gate and the audit check apply, and the other two reads', () => {
    expect((['system.secureEntry', 'system.documentEdited', 'system.removeThisMac'] as const).map((c) => [CHANNELS[c].kind, (CHANNELS[c] as { auth?: 'public' }).auth ?? null])).toEqual([
      ['read', 'public'],
      ['read', null],
      ['write', null]
    ])
    expect((CHANNELS['system.removeThisMac'] as { allowWhenReadOnly?: true }).allowWhenReadOnly).toBeUndefined()
  })

  it('turns secure typing on and off for the calling window, signed out too, and sets the unsaved dot for anyone signed in', async () => {
    const m = computer('darwin')
    expect(await m.ipc.ok('system.secureEntry', { on: true })).toEqual({ on: true })
    expect(await m.ipc.ok('system.secureEntry', { on: false })).toEqual({ on: false })
    expect((await m.ipc.call('system.documentEdited', { edited: true })).ok).toBe(false)
    for (const role of ROLES as readonly Role[]) {
      m.ipc.signInAs(role)
      expect(await m.ipc.ok('system.documentEdited', { edited: true })).toEqual({ edited: true })
    }
    const r = await m.ipc.call('system.secureEntry', { on: 'yes' } as never)
    expect(r.ok ? 'served' : r.error.code).toBe('invalid')
    expect(m.asked).toEqual([`secure ${m.ipc.senderId} true`, `secure ${m.ipc.senderId} false`, ...ROLES.map(() => `edited ${m.ipc.senderId} true`)])
  })

  // P9.73ab (pass 358, B4-CB4-2): a signed-out page can't clear the dot (the channel needs a session) and a reloaded
  // page runs no cleanup, so main clears it when the session ends or the page goes.
  it.each([undefined, { reason: 'idle' }])('clears the unsaved dot itself when the window signs out (%o)', async (req) => {
    const m = computer('darwin')
    const s = m.ipc.senderId
    m.ipc.signInAs('staff')
    expect(await m.ipc.ok('system.documentEdited', { edited: true })).toEqual({ edited: true })
    await m.ipc.ok('auth.signOut', req as never)
    await new Promise((r) => setTimeout(r, 10))
    expect(m.asked).toEqual([`edited ${s} true`, `edited ${s} false`])
    expect((await m.ipc.call('system.documentEdited', { edited: false })).ok).toBe(false)
    expect(m.asked).toHaveLength(2)
  })

  it('clears the unsaved dot once when the page goes, and not again once the page has cleared it', async () => {
    const m = computer('darwin')
    const s = m.ipc.senderId
    m.ipc.signInAs('partner')
    await m.ipc.ok('system.documentEdited', { edited: true })
    m.pageGoes()
    await new Promise((r) => setTimeout(r, 10))
    m.pageGoes()
    await new Promise((r) => setTimeout(r, 10))
    expect(m.asked).toEqual([`edited ${s} true`, `edited ${s} false`])
    await m.ipc.ok('system.documentEdited', { edited: true })
    await m.ipc.ok('system.documentEdited', { edited: false })
    m.pageGoes()
    await m.ipc.ok('auth.signOut', undefined)
    await new Promise((r) => setTimeout(r, 10))
    expect(m.asked).toEqual([`edited ${s} true`, `edited ${s} false`, `edited ${s} true`, `edited ${s} false`])
  })

  it('removes the data from a Mac only for a partner who entered the password again, after a backup in the last hour, with one audit entry', async () => {
    const now = new Date()
    const m = computer('darwin', { now: () => now })
    for (const role of ['staff', 'manager'] as const) {
      m.signIn(role, true)
      expect(await refusal(m), role).toBe('forbidden')
    }
    m.signIn('partner', false)
    expect(await refusal(m)).toBe('forbidden (reauth)')
    m.signIn('partner', true)
    expect(await refusal(m)).toBe('conflict')
    m.backupAt(new Date(now.getTime() - 2 * 3_600_000))
    expect(await refusal(m)).toBe('conflict')
    // Another computer has the data folder open.
    m.backupAt(new Date(now.getTime() - 10 * 60_000))
    writeLease(m.data, { version: 1, pc: 'MADE-UP-OTHER-MAC', user: 'someone', since: now.toISOString(), heartbeat: now.toISOString() })
    expect(await refusal(m)).toBe('conflict')
    rmSync(join(m.data, 'data-lease.json'))
    expect(m.asked).not.toContain('close')
    const audited = m.ipc.auditCount()
    const answer = await m.ipc.ok('system.removeThisMac', undefined)
    expect(m.ipc.auditCount() - audited).toBe(1)
    expect(answer.removing).toEqual([join(m.data, 'aeterna.db'), join(m.data, 'documents'), join(m.data, 'logs'), m.userData, join(m.home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm')])
    expect(answer.kept).toEqual([join(m.data, 'backups')])
    expect(answer.leftForYou.join(' ')).toContain('Keychain')
    // Nothing goes until after the answer: then the database closes, the files go, and the app quits.
    expect(readFileSync(join(m.data, 'aeterna.db'), 'utf8')).toBe('made-up database')
    await m.runLater()
    expect(m.asked.slice(-2)).toEqual(['close', 'quit'])
    expect(answer.removing.filter((p) => { try { readFileSync(p); return true } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT' } })).toEqual([])
    expect(readFileSync(join(m.data, 'backups', 'made-up.aeb'), 'utf8')).toBe('made-up backup')
  })

  it('refuses the removal under a read-only licence, before anything is looked at', async () => {
    const m = computer('darwin', { readOnly: true })
    m.signIn('partner', true)
    m.backupAt(new Date())
    expect(await refusal(m)).toBe('read_only')
    expect({ asked: m.asked, later: m.hasLater() }).toEqual({ asked: [], later: false })
  })

  it('on Windows answers secure typing and the dot without calling the Mac’s side, and refuses the removal before anything is looked at', async () => {
    const m = computer('win32')
    expect(await m.ipc.ok('system.secureEntry', { on: true })).toEqual({ on: false })
    m.signIn('partner', true)
    m.backupAt(new Date())
    expect(await m.ipc.ok('system.documentEdited', { edited: true })).toEqual({ edited: false })
    m.pageGoes()
    const audited = m.ipc.auditCount()
    const r = await m.ipc.call('system.removeThisMac', undefined)
    expect(r.ok ? 'served' : `${r.error.code}: ${r.error.message}`).toBe('unavailable: That works only in AETERNA CRM on a Mac.')
    expect({ asked: m.asked, later: m.hasLater(), audit: m.ipc.auditCount() - audited }).toEqual({ asked: [], later: false, audit: 0 })
    expect(readFileSync(join(m.data, 'aeterna.db'), 'utf8')).toBe('made-up database')
    // P9.73ab: nothing was marked, so a sign-out asks nothing of the Mac's side either.
    await m.ipc.ok('auth.signOut', undefined)
    await new Promise((r) => setTimeout(r, 10))
    expect(m.asked).toEqual([])
  })
})
