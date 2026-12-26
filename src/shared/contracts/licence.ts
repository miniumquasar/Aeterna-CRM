/**
 * Licence: the 60-day trial, licence keys, renewal, grace and read-only.
 * Owned by the licence domain (docs/DOMAINS.md).
 *
 * The policy (RELEASE_PLAN.md, Level 3):
 *   - one licence per firm, on any number of the firm's PCs, £175 a year;
 *   - a 60-day trial from the first run on a PC, every feature;
 *   - offline keys signed by Bitopi (Ed25519) naming the firm and the days
 *     they cover; changing one character breaks the signature;
 *   - a reminder from 30 days before the end, then 3 days' grace after a
 *     licence ends, then read-only: everything stays viewable, and nothing
 *     can be added, changed or deleted except what this list keeps open
 *     (the channels flagged allowWhenReadOnly; 01_PRD.md §6.3):
 *       signing in and out, invitations, password changes, sign-out time
 *       and setup, with making or opening a new practice in a shared
 *       network folder (auth.*, account.*, setup.*,
 *       data.chooseNetworkFolder);
 *       people (people.*) and the firm's details (firm.update);
 *       backups, restores and the recovery sheet (backup.*, recovery.*,
 *       unlock.*);
 *       licence entry and the trial (licence.activate, .chooseTrial);
 *       appearance, notifications and their settings (appearance.set,
 *       notifications.*);
 *       the exports and prints: the audit CSV, the risk CSV, the practice
 *       report PDF, an invoice's print and PDF, the import report, the
 *       HMRC API log CSV (audit.exportCsv, risk.exportCsv,
 *       reports.exportPdf, invoices.print, .savePdf, import.saveReport,
 *       hmrcApiLog.export; OD-37);
 *       the reveals (clients.reveal, aml.reveal, vault.reveal,
 *       references.revealAuthorisationCode), opening the vault, changing
 *       its passphrase and withdrawing a client's permission
 *       (vault.unlock, .changePassphrase, .withdrawConsent);
 *       what the import held back: showing one held value, still behind
 *       a recent password, and discarding held rows, which deletes the
 *       held personal data (import.revealHeld, .discardHeld; 07 §10);
 *       disconnecting from HMRC, which forgets the practice's HMRC tokens
 *       on this PC (hmrcConnection.disconnect; OD-37);
 *       the window's page reporting an error of its own, saved as a crash
 *       report on this PC (system.reportRendererError);
 *       scanning the client folders, which records what they hold and
 *       changes no client's record (files.scanNow; behind the
 *       clientFolders switch, block 11B).
 *     Every other setting is refused with the rest: email (its settings,
 *     test email and Microsoft 365 sign-in), Companies House, the
 *     assistant, billing numbering and defaults, practice identifiers,
 *     setting up the vault, its government sign-in switch, storing logins
 *     and printing its passphrase sheet, and HMRC's connect and reconnect,
 *     its settings and environment (hmrcConnection.connect,
 *     .saveSettings) with every other HMRC write. So are attaching a held
 *     row to a client (import.attributeHeld), treating a deadline as
 *     history or as live work and sweeping old open periods
 *     (deadlines.setHistoric, deadlines.sweep), and choosing where client
 *     folders are kept or connecting a PC to them (fileLocation.choose,
 *     .connect), with every other change to a client's files.
 *
 * The main process decides (src/main/licence/); the screens show what it
 * says. The pure helpers (the shape of a key as it is typed, a key found in
 * a pasted email, file names that carry the licence holder's name) are in
 * src/shared/domain/licence-keys.ts, imported from there by both sides, so
 * they agree.
 */
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type * from '../domain/licence-keys'

// ── The policy's numbers ────────────────────────────────────────────────────

export const TRIAL_DAYS = 60
/** Reminders (the banner and a daily desktop notification) start this many days before the end. */
export const REMINDER_DAYS = 30
/** After a licence ends, this many days with everything working, then read-only. The trial has no grace. */
export const GRACE_DAYS = 3
export const LICENCE_PRICE_PENCE = 17_500
export const LICENCE_TERM_MONTHS = 12

// ── Status ──────────────────────────────────────────────────────────────────

/**
 * trial          the 60 days from the first run on this PC
 * licensed       a key covers today
 * grace          the 3 days after a licence ended: everything still works
 * trial_expired  read-only: the trial ended and no key covers today
 * expired        read-only: the licence and its grace ended
 */
export type LicenceState = 'trial' | 'licensed' | 'grace' | 'trial_expired' | 'expired'

export interface LicenceStatus {
  state: LicenceState
  /** True once the trial or the licence (and its grace) has ended: every write is refused. */
  readOnly: boolean
  /** The last day of the licence or the trial, inclusive (during grace and after, the licence's last day). */
  validUntil: CivilDate | null
  /** Days of use left, counting today; during grace, days of grace left; 0 when read-only. */
  daysRemaining: number
  /** The days the current run of licences (or the trial, or the grace) covers, for showing how much is left. */
  periodDays: number
  /** A reminder is due: 30 days or fewer left, or in grace. */
  remind: boolean
  trialStartedOn: CivilDate | null
  /** The trial's last day, inclusive. */
  trialEndsOn: CivilDate | null
  /** A licence entered here that starts later (bought during the trial, or a renewal entered early). */
  pendingFrom: CivilDate | null
  /** The last day of grace, inclusive, once a licence has ended or while one runs. */
  graceEndsOn: CivilDate | null
  /** The firm the licence names (the key's own name), or null when no key has been entered. */
  licensedTo: string | null
  /** The day the licence counts from: today, or a later day this PC has already seen. */
  today: CivilDate
  /** This PC's clock is behind a time AETERNA CRM has already seen, so days are counted from that time. */
  clockWarning: boolean
  /** The trial's records on this PC were changed outside the app, so the trial no longer counts here. */
  trialForfeited: boolean
  /** This copy can check keys (it trusts at least one Bitopi signing key). */
  configured: boolean
  /** A copy run from source: it also accepts development keys, which an installed copy never does. */
  development: boolean
  /** When someone chose the free trial in the setup wizard, or null. */
  trialChosenAt: string | null
}

// ── Keys on this PC ─────────────────────────────────────────────────────────

/**
 * current      covers today
 * upcoming     starts later
 * ended        its days are over
 * withdrawn    Bitopi has withdrawn it (refunded, replaced or reported lost)
 * not_accepted this copy doesn't accept it (a development key in an installed copy, another PC's key)
 * clock_reset  a key that reset the clock check on this PC
 */
export type LicenceKeyStanding = 'current' | 'upcoming' | 'ended' | 'withdrawn' | 'not_accepted' | 'clock_reset'

export interface LicenceKeyRecord {
  /** `${signingKeyId}:${serial}`, unique per key. */
  id: string
  /** The licence number as Bitopi quotes it: '000012' (or '1/000012' under a newer signing key). */
  serial: string
  kind: 'term' | 'clock_reset'
  /** The firm the key names. */
  firm: string
  /** '12 months'. */
  term: string
  issuedOn: CivilDate
  startsOn: CivilDate
  validUntil: CivilDate
  /** Locked to one PC (only ever when Bitopi was asked for that). */
  machineBound: boolean
  standing: LicenceKeyStanding
  /** Why a key doesn't count, in a sentence, or null. */
  note: string | null
  /** When and by whom it was entered on this PC; null for a key this PC already held (from an earlier installation). */
  enteredAt: string | null
  enteredBy: string | null
  /** Signed with the development key (only accepted by copies run from source). */
  development: boolean
}

export interface LicenceKeys {
  /** Newest first. */
  keys: LicenceKeyRecord[]
  /** This PC's machine code: Bitopi needs it only for a key locked to one PC or a clock reset. */
  machineCode: string
  /** Partners and managers enter licence keys; everyone sees the licence. */
  canEnterKeys: boolean
}

export interface LicenceKeyInput {
  /** As pasted or typed: case, spaces, dashes and line breaks don't matter. */
  key: string
}

/** What a key says, before it is entered. */
export interface LicenceKeyPreview {
  id: string
  serial: string
  kind: 'term' | 'clock_reset'
  firm: string
  term: string
  issuedOn: CivilDate
  startsOn: CivilDate
  validUntil: CivilDate
  machineBound: boolean
  development: boolean
  /** The licence's last day once this key is entered. */
  validUntilAfter: CivilDate | null
  /** The key's days start after today (a renewal entered early, or a licence bought during the trial). */
  startsLater: boolean
  /** The key names a different firm from Settings → Firm (that's fine: the key's name is the licence holder). */
  firmNameDiffers: boolean
  /** The firm's name from Settings → Firm, when it differs. */
  firmOnRecord: string | null
}

export interface LicenceActivation {
  kind: 'term' | 'clock_reset'
  /** What the key added: '12 months', or 'Clock check reset'. */
  added: string
  /** The licence's last day before the key, when a licence was running. */
  previousValidUntil: CivilDate | null
  newValidUntil: CivilDate | null
  licensedTo: string | null
  firmNameDiffers: boolean
  status: LicenceStatus
}

export interface ClipboardKey {
  /** The licence key found on the clipboard (grouped in 8s), or null. Nothing else on the clipboard is sent. */
  key: string | null
}

// ── The channels ────────────────────────────────────────────────────────────

export interface LicenceContract {
  /** The licence's state: works signed out (sign-in and setup show it). */
  'licence.status': ChannelSpec<void, LicenceStatus>
  /** The keys entered on this PC, the machine code, and whether the person can enter keys. */
  'licence.keys': ChannelSpec<void, LicenceKeys>
  /** Checks a key without entering it: who it names and the days it covers, or why it can't be used. */
  'licence.check': ChannelSpec<LicenceKeyInput, LicenceKeyPreview>
  /** Enters a key on this PC (partners and managers). Allowed when read-only: that is how read-only ends. */
  'licence.activate': ChannelSpec<LicenceKeyInput, LicenceActivation>
  /** The setup wizard: the practice chooses the 60-day trial for now. */
  'licence.chooseTrial': ChannelSpec<void, LicenceStatus>
  /** A licence key on the clipboard (the Paste key button), and nothing else from it. */
  'licence.clipboardKey': ChannelSpec<void, ClipboardKey>
}

export const licenceChannels = {
  'licence.status': { kind: 'read', auth: 'public' },
  'licence.keys': { kind: 'read' },
  'licence.check': { kind: 'read' },
  'licence.activate': { kind: 'write', allowWhenReadOnly: true },
  'licence.chooseTrial': { kind: 'write', allowWhenReadOnly: true },
  'licence.clipboardKey': { kind: 'read' }
} as const satisfies ChannelTable<LicenceContract>
