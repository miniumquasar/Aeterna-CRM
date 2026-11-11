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
 *       and setup (auth.*, account.*, setup.*);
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
 *       disconnecting from HMRC, which forgets the practice's HMRC tokens
 *       on this PC (hmrcConnection.disconnect; OD-37);
 *       the window's page reporting an error of its own, saved as a crash
 *       report on this PC (system.reportRendererError).
 *     Every other setting is refused with the rest: email (its settings,
 *     test email and Microsoft 365 sign-in), Companies House, the
 *     assistant, billing numbering and defaults, practice identifiers,
 *     setting up the vault, its government sign-in switch, storing logins
 *     and printing its passphrase sheet, and HMRC's connect and reconnect,
 *     its settings and environment (hmrcConnection.connect,
 *     .saveSettings) with every other HMRC write.
 *
 * The main process decides (src/main/licence/); the screens show what it
 * says. The pure helpers at the end (the shape of a key as it is typed, a
 * key found in a pasted email, file names that carry the licence holder's
 * name) are shared so both sides agree.
 */
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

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

// ── Key text, shared by the key box (as you type) and the main process ─────

/** Crockford base32: no I, L, O or U. */
export const KEY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** The shortest and longest a whole key can be, in key characters (a firm's name of 2 to 100 bytes). */
export const KEY_MIN_CHARS = 136
export const KEY_MAX_CHARS = 293
/** Keys in the first format, which named no firm, were exactly this long. */
export const OLDER_KEY_CHARS = 128

/** Upper-cases, drops spaces, dashes, dots and line breaks, and reads O as 0 and I or L as 1. */
export function normaliseKeyText(input: string): string {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[\s\-_.,·–—]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

/** A key shown in groups of 8: 'ABCD1234-EFGH5678-…'. */
export function groupKey(normalised: string): string {
  return normalised.match(/.{1,8}/g)?.join('-') ?? ''
}

export type KeyShape =
  | { kind: 'empty' }
  | { kind: 'foreign_characters'; characters: string[] }
  | { kind: 'too_short'; length: number }
  | { kind: 'too_long'; length: number }
  | { kind: 'older_format' }
  | { kind: 'complete'; length: number }

/** What a key box holds so far, judged on its characters and length alone (the signature is checked in the main process). */
export function keyShape(input: string): KeyShape {
  const text = normaliseKeyText(input)
  if (text === '') return { kind: 'empty' }
  const foreign = [...new Set([...text].filter((ch) => !KEY_ALPHABET.includes(ch)))]
  if (foreign.length) return { kind: 'foreign_characters', characters: foreign.slice(0, 5) }
  if (text.length === OLDER_KEY_CHARS) return { kind: 'older_format' }
  if (text.length < KEY_MIN_CHARS) return { kind: 'too_short', length: text.length }
  if (text.length > KEY_MAX_CHARS) return { kind: 'too_long', length: text.length }
  return { kind: 'complete', length: text.length }
}

/** A sentence for a key box that can't hold a whole key yet, or null when it might. */
export function keyShapeProblem(shape: KeyShape): string | null {
  switch (shape.kind) {
    case 'foreign_characters': {
      const shown = shape.characters.map((c) => `“${c}”`).join(', ')
      const verb = shape.characters.length === 1 ? 'isn’t' : 'aren’t'
      return `A licence key has only letters and numbers, and ${shown} ${verb} part of one. Paste the key again from Bitopi’s email.`
    }
    case 'too_short':
      return `That’s ${shape.length} characters, and a whole key has about 170. Paste the whole key from Bitopi’s email; spaces and dashes don’t matter.`
    case 'too_long':
      return 'That’s longer than any licence key. Paste just the key from Bitopi’s email, without the rest of the message.'
    case 'older_format':
      return 'This looks like a key in the first format, which didn’t name the firm. Ask Bitopi for a replacement key; it costs nothing.'
    default:
      return null
  }
}

const KEY_RUN_TOKEN = /^[0-9A-Z]+(?:-[0-9A-Z]+)*-?$/

/**
 * A licence key inside pasted text (a whole email, say), grouped in 8s, or
 * null. The text itself is used when it is nothing but a key; otherwise the
 * longest run of upper-case key groups, as Bitopi's emails print them.
 */
export function findKeyInText(text: string): string | null {
  const whole = normaliseKeyText(text)
  const fits = (s: string): boolean => s.length >= OLDER_KEY_CHARS && s.length <= KEY_MAX_CHARS && [...s].every((ch) => KEY_ALPHABET.includes(ch))
  if (fits(whole)) return groupKey(whole)
  let best = ''
  let run: string[] = []
  const close = (): void => {
    const joined = normaliseKeyText(run.join(''))
    if (joined.length > best.length && fits(joined)) best = joined
    run = []
  }
  for (const token of String(text ?? '').split(/\s+/)) {
    if (token && KEY_RUN_TOKEN.test(token)) run.push(token)
    else close()
  }
  close()
  return best ? groupKey(best) : null
}

// ── Words both sides use ────────────────────────────────────────────────────

/** '1 day', '12 days'. */
export function dayCount(n: number): string {
  return n === 1 ? '1 day' : `${n.toLocaleString('en-GB')} days`
}

/** Whose licence this is, in a few words: 'Licensed to Firm Ltd', 'Free trial', 'Trial ended'. */
export function licenceLabel(s: Pick<LicenceStatus, 'state' | 'licensedTo'>): string {
  if (s.state === 'trial') return 'Free trial'
  if (s.state === 'trial_expired') return 'Trial ended'
  return s.licensedTo ? `Licensed to ${s.licensedTo}` : 'Licence ended'
}

// ── File names that carry the licence holder's name ────────────────────────

const UNSAFE_IN_FILE_NAMES = '\\/:*?"<>|'
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function cleanPart(text: string, max: number): string {
  const safe = Array.from(String(text ?? '').normalize('NFC'), (ch) => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 || UNSAFE_IN_FILE_NAMES.includes(ch) ? ' ' : ch
  }).join('')
  const cleaned = safe.replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\s.]+$/, '')
  return RESERVED_WINDOWS_NAMES.test(cleaned) ? `${cleaned} file` : cleaned
}

/**
 * The name for a saved report or export, carrying the licence holder's
 * name (the policy's answer to one firm's key used by another), safe on
 * Windows and macOS:
 *
 *   licensedFileName('Practice report', 'Alder & Birch LLP', '2026-10-20', 'pdf')
 *     → 'Practice report - Alder & Birch LLP - 2026-10-20.pdf'
 *
 * `holder` is the licence holder (or, on the trial, the firm's own name);
 * null leaves it out. The date is YYYY-MM-DD so saved files sort in order.
 */
export function licensedFileName(title: string, holder: string | null, date: CivilDate, extension: string): string {
  const ext = String(extension ?? '')
    .replace(/^\.+/, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 10)
  const parts = [cleanPart(title, 80) || 'AETERNA CRM', holder ? cleanPart(holder, 80) : '', cleanPart(date, 10)].filter(Boolean)
  const base = parts.join(' - ')
  return ext ? `${base}.${ext}` : base
}
