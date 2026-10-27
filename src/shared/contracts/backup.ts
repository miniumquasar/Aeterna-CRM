/**
 * Backups, restore, the database key's recovery sheet, and unlocking a
 * database whose key file is lost. Owned by the backup domain (docs/DOMAINS.md).
 *
 * What a backup is: a verified copy of the encrypted database plus every
 * file in the documents folder (each encrypted with keys derived from the
 * database key, and kept once in the backup folder however many backups
 * there are). Never the key file, never Electron's own data. One automatic
 * backup a day; the newest 14 automatic ones are kept, and backups made with
 * Back up now stay until a partner deletes them. A restore is checked and
 * prepared, then swapped in when AETERNA CRM next starts, with a safety copy
 * of the database it replaces.
 *
 * The recovery sheet carries the database key in 13 groups of 5 characters.
 * The last character of each group is a check character, so a typing slip is
 * caught as it is typed and its group named. The codec is at the end of this
 * file, shared so the screens check as you type and the main process checks
 * again.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

// ── Backups ─────────────────────────────────────────────────────────────────

export type BackupKind = 'automatic' | 'manual'

/** How many automatic backups are kept (the newest). Manual ones stay until deleted. */
export const KEEP_AUTOMATIC_BACKUPS = 14
/** The time of day automatic backups are made, unless a partner or manager changes it. */
export const DEFAULT_BACKUP_TIME = '12:30'

export interface BackupTestResult {
  at: string
  ok: boolean
  /** One sentence for the screen. */
  summary: string
  problems: string[]
  testedBy: string | null
}

export interface BackupRecord {
  id: number
  fileName: string
  /** The folder the file is in. */
  folder: string
  kind: BackupKind
  createdAt: string
  /** The person who pressed Back up now; null for an automatic backup. */
  madeBy: string | null
  note: string | null
  /** The backup file itself (the database and the list of documents). */
  bytes: number
  clients: number
  documents: number
  documentsBytes: number
  /** Documents that couldn't be read when the backup was made. */
  documentsMissing: number
  appVersion: string
  keyFingerprint: string
  /** Made with a key other than this PC's (restoring it needs that key's recovery sheet). */
  otherKey: boolean
  /** The file is still where it was saved (a drive may be unplugged). */
  present: boolean
  test: BackupTestResult | null
}

export type BackupActivityKind = 'backup' | 'test' | 'restore' | 'tidy'

/** The job running now, for a progress bar. */
export interface BackupActivity {
  activity: BackupActivityKind
  /** database, documents, writing, checking, tidying */
  stage: string
  done: number
  total: number
}

export interface BackupSettings {
  /** One automatic backup a day. */
  automatic: boolean
  /** 'HH:MM', this PC's local time. */
  time: string
  /** A folder chosen for backups (another drive, a NAS), or null for the app's own folder. */
  folder: string | null
}

export interface BackupFolderView {
  /** Where the next backup goes. */
  path: string
  /** True for the app's own folder, inside the data folder. */
  isDefault: boolean
  /** The folder chosen, when one is (it may be unavailable just now). */
  chosen: string | null
  /** The chosen folder can't be written to now, so backups go to the app's own folder: why, in a sentence. */
  problem: string | null
  /** The folder is on the same drive as the database, so a failed drive takes both. */
  sameDriveAsData: boolean
}

export interface PendingRestore {
  fileName: string
  backupMadeAt: string | null
  requestedBy: string | null
  requestedAt: string
  clients: number
  documents: number
  /** The backup was made with another key, which goes into the key file with it. */
  changesKey: boolean
}

export interface BackupOverview {
  /** False when backups can't be made here (no database file, or its key can't be read): `unavailableReason` says why. */
  available: boolean
  unavailableReason: string | null
  settings: BackupSettings
  folder: BackupFolderView
  lastBackup: { at: string; kind: BackupKind; fileName: string } | null
  /** When the next automatic backup is due (it may be due already), or null when they are off. */
  nextDue: string | null
  /** The last automatic backup failed: when, and why. Cleared by the next one that works. */
  lastError: { at: string; message: string } | null
  lastTest: (BackupTestResult & { fileName: string }) | null
  running: BackupActivity | null
  count: number
  /** The backup files and their stored documents, in bytes. */
  totalBytes: number
  keep: number
  /** This PC's key, as printed under the key on its recovery sheet ('4415-DECD'). */
  keyFingerprint: string | null
  pendingRestore: PendingRestore | null
  /** Partners delete and restore backups. */
  canRestore: boolean
}

export interface BackupMade {
  backup: BackupRecord
  /** Documents put in the backup folder for the first time. */
  newDocuments: number
  /** The chosen folder wasn't available, so the backup went to the app's own folder: why. */
  fellBack: string | null
}

export interface BackupIdInput {
  id: number
}

export interface CreateBackupInput {
  /** A short note ('Before the year-end changes'). */
  note?: string | null
}

export interface SaveBackupSettingsInput {
  automatic?: boolean
  time?: string
  /** null puts backups back in the app's own folder. A folder is chosen with backup.chooseFolder. */
  folder?: null
}

/** What a backup file says about itself before the key is given. */
export interface BackupFileSummary {
  fileName: string
  createdAt: string | null
  appVersion: string | null
  /** The key it needs, as printed under the key on the recovery sheet. */
  keyFingerprint: string
  kind: BackupKind
  clients: number
  documents: number
  /** Stored documents found in the folder beside the file. */
  documentsInFolder: number
  bytes: number
  /** This PC's own key opens it, so no key needs typing. */
  ownKey: boolean
}

export interface ChosenBackupFile {
  /** Stands for the file chosen; the path stays in the main process. Good for half an hour. */
  token: string
  summary: BackupFileSummary
}

export interface RestoreFileInput {
  token: string
  /** The key as typed from the recovery sheet; left out when this PC's own key opens the backup. */
  recoveryKey?: string | null
}

export interface RestorePrepared {
  pending: PendingRestore
  /** Documents that will be put back at the restart. */
  documentsToRestore: number
  /** Sentences about anything left out (documents missing from the folder, damaged ones). */
  warnings: string[]
  /** True when the app restarts by itself (a new PC, during setup). */
  restarting: boolean
}

// ── The recovery sheet ──────────────────────────────────────────────────────

export interface RecoverySheetStatus {
  /** The current key's sheet hasn't been saved or printed yet (the banner shows for partners). */
  needed: boolean
  /** The key's fingerprint, as printed on the sheet ('4415-DECD'); null when no key can be read here. */
  fingerprint: string | null
  /** The latest time this key's sheet was saved or printed. */
  last: { at: string; by: string; method: 'pdf' | 'print' } | null
  /** Partners save and print the sheet. */
  canPrint: boolean
  /** Sheets were made before for another key: the key has changed since. */
  keyChanged: boolean
}

export interface RecoverySheetSaved {
  /** False when the person cancelled the save or print dialog. */
  done: boolean
  status: RecoverySheetStatus
}

// ── Unlocking with the recovery sheet (before the database is open) ────────

export type UnlockProblem = 'missing_key' | 'unreadable_key' | 'wrong_key'

export interface UnlockStatus {
  /** True only in the unlock window that start-up opens. */
  active: boolean
  problem: UnlockProblem | null
  /** Where the data folder is, so the person knows which practice this is. */
  dataFolder: string | null
}

export interface UnlockInput {
  recoveryKey: string
}

export interface UnlockResult {
  /** The key opened the database; start-up carries on and the window closes. */
  unlocked: true
  fingerprint: string
}

// ── The channels ────────────────────────────────────────────────────────────

export interface BackupContract {
  /** Partners and managers: last and next backup, the folder, the schedule, a restore waiting. */
  'backup.status': ChannelSpec<void, BackupOverview>
  'backup.list': ChannelSpec<void, BackupRecord[]>
  /** Back up now (partners and managers). */
  'backup.create': ChannelSpec<CreateBackupInput | void, BackupMade>
  /** A full trial restore that changes nothing: the database opened with the key and checked, every document decrypted and checked. */
  'backup.test': ChannelSpec<BackupIdInput, BackupRecord>
  /** Partners: the file, and stored documents no other backup lists. */
  'backup.delete': ChannelSpec<BackupIdInput, BackupOverview>
  'backup.saveSettings': ChannelSpec<SaveBackupSettingsInput, BackupOverview>
  /** Shows the system's folder dialog and saves the folder chosen (null when cancelled). */
  'backup.chooseFolder': ChannelSpec<void, BackupOverview | null>
  /** Opens the backup folder in Explorer. */
  'backup.openFolder': ChannelSpec<void, { opened: true }>
  /** Partners, with their password confirmed: prepares a restore of a backup in the list, swapped in at the next start. */
  'backup.restore': ChannelSpec<BackupIdInput, RestorePrepared>
  /** A backup file from anywhere (a USB drive, a new PC): partners, or anyone while nobody can sign in yet. */
  'backup.chooseFile': ChannelSpec<void, ChosenBackupFile | null>
  'backup.restoreFile': ChannelSpec<RestoreFileInput, RestorePrepared>
  'backup.cancelRestore': ChannelSpec<void, BackupOverview>
  /** Restarts AETERNA CRM so a prepared restore is swapped in. */
  'backup.restartToRestore': ChannelSpec<void, { restarting: true }>

  'recovery.status': ChannelSpec<void, RecoverySheetStatus>
  /** Partners, with their password confirmed: saves the sheet as a PDF where they choose. */
  'recovery.savePdf': ChannelSpec<void, RecoverySheetSaved>
  /** Partners, with their password confirmed: prints the sheet through the system's print dialog. */
  'recovery.print': ChannelSpec<void, RecoverySheetSaved>

  /** The unlock window's state (start-up step 3 answers it before the registry exists). */
  'unlock.status': ChannelSpec<void, UnlockStatus>
  'unlock.submit': ChannelSpec<UnlockInput, UnlockResult>
  /** Closes the unlock window without unlocking; start-up stops with its explanation. */
  'unlock.quit': ChannelSpec<void, { closing: true }>
}

export const backupChannels = {
  'backup.status': { kind: 'read' },
  'backup.list': { kind: 'read' },
  'backup.create': { kind: 'write', allowWhenReadOnly: true },
  'backup.test': { kind: 'write', allowWhenReadOnly: true },
  'backup.delete': { kind: 'write', allowWhenReadOnly: true },
  'backup.saveSettings': { kind: 'write', allowWhenReadOnly: true },
  'backup.chooseFolder': { kind: 'write', allowWhenReadOnly: true },
  'backup.openFolder': { kind: 'read' },
  'backup.restore': { kind: 'write', allowWhenReadOnly: true },
  'backup.chooseFile': { kind: 'read', auth: 'public' },
  'backup.restoreFile': { kind: 'write', auth: 'public', allowWhenReadOnly: true },
  'backup.cancelRestore': { kind: 'write', allowWhenReadOnly: true },
  'backup.restartToRestore': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },

  'recovery.status': { kind: 'read' },
  'recovery.savePdf': { kind: 'write', allowWhenReadOnly: true },
  'recovery.print': { kind: 'write', allowWhenReadOnly: true },

  'unlock.status': { kind: 'read', auth: 'public' },
  'unlock.submit': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'unlock.quit': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false }
} as const satisfies ChannelTable<BackupContract>

// ── Times ───────────────────────────────────────────────────────────────────

/** 'HH:MM' on the 24-hour clock, or null. */
export function parseBackupTime(time: unknown): { hour: number; minute: number } | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof time === 'string' ? time : '')
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null
}

/** The times offered for the daily backup: every half hour. */
export const BACKUP_TIME_CHOICES: readonly string[] = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

// ── The recovery key on the sheet ───────────────────────────────────────────
//
// The 32-byte key and a 4-bit check of the whole key make 260 bits: 52
// characters of Crockford's base 32 (no I, L, O or U, so nothing looks like
// anything else). They are printed in 13 numbered groups of 4, each followed
// by its check character (Luhn mod 32 over the group's number and its four
// characters), so every single-character slip is caught and its group named,
// and a group typed in the wrong place fails too.

export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const RECOVERY_GROUPS = 13
/** Characters in a group, its check character included. */
export const RECOVERY_GROUP_LENGTH = 5
export const RECOVERY_KEY_LENGTH = RECOVERY_GROUPS * RECOVERY_GROUP_LENGTH

const DATA_PER_GROUP = RECOVERY_GROUP_LENGTH - 1
const KEY_BYTES = 32

/** A typed character as the sheet's alphabet reads it: case ignored, O as 0, I and L as 1; null when it isn't one. */
export function recoverySymbol(ch: string): number | null {
  const c = ch.toUpperCase()
  const mapped = c === 'O' ? '0' : c === 'I' || c === 'L' ? '1' : c
  const i = RECOVERY_ALPHABET.indexOf(mapped)
  return mapped.length === 1 && i >= 0 ? i : null
}

/** What was typed, with spaces, dashes and dots taken out and the look-alikes read as the sheet means them. */
export function normaliseRecoveryText(text: string): string {
  let out = ''
  for (const ch of String(text ?? '')) {
    if (/[\s\-.·_]/.test(ch)) continue
    const v = recoverySymbol(ch)
    out += v === null ? ch.toUpperCase() : RECOVERY_ALPHABET[v]
  }
  return out
}

function luhnCheck(values: readonly number[]): number {
  const n = RECOVERY_ALPHABET.length
  let factor = 2
  let sum = 0
  for (let i = values.length - 1; i >= 0; i--) {
    let addend = factor * values[i]
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / n) + (addend % n)
    sum += addend
  }
  return (n - (sum % n)) % n
}

/** The check character's value for a group's four characters (`group` counts from 1). */
export function groupCheckSymbol(group: number, data: readonly number[]): number {
  return luhnCheck([group, ...data])
}

/** A 4-bit check over the whole key (FNV-1a), carried in the bits the 52 characters have spare. */
function wholeKeyCheck(bytes: readonly number[]): number {
  let h = 0x811c9dc5
  for (const b of bytes) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h ^ (h >>> 4) ^ (h >>> 8) ^ (h >>> 16) ^ (h >>> 24)) & 0xf
}

function hexBytes(hex: string): number[] | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null
  const out: number[] = []
  for (let i = 0; i < 64; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16))
  return out
}

/** The key's 13 groups as printed on the sheet ('7KQFM'), for a 64-hex key. */
export function recoveryGroups(hexKey: string): string[] {
  const bytes = hexBytes(hexKey)
  if (!bytes) throw new Error('A database key is 64 hexadecimal characters.')
  const bits: number[] = []
  for (const b of bytes) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1)
  const check = wholeKeyCheck(bytes)
  for (let i = 3; i >= 0; i--) bits.push((check >> i) & 1)
  const symbols: number[] = []
  for (let i = 0; i < bits.length; i += 5) symbols.push((bits[i] << 4) | (bits[i + 1] << 3) | (bits[i + 2] << 2) | (bits[i + 3] << 1) | bits[i + 4])
  const groups: string[] = []
  for (let g = 0; g < RECOVERY_GROUPS; g++) {
    const data = symbols.slice(g * DATA_PER_GROUP, (g + 1) * DATA_PER_GROUP)
    groups.push([...data, groupCheckSymbol(g + 1, data)].map((v) => RECOVERY_ALPHABET[v]).join(''))
  }
  return groups
}

/** empty, partly typed, right, a slip (it fails its check), or a character the sheet never uses. */
export type GroupState = 'empty' | 'incomplete' | 'ok' | 'slip' | 'not_on_sheet'

/** One group as typed so far (`group` counts from 1). */
export function checkRecoveryGroup(group: number, typed: string): GroupState {
  const text = normaliseRecoveryText(typed)
  if (!text) return 'empty'
  const values = Array.from(text, recoverySymbol)
  if (values.some((v) => v === null)) return 'not_on_sheet'
  if (text.length < RECOVERY_GROUP_LENGTH) return 'incomplete'
  if (text.length > RECOVERY_GROUP_LENGTH) return 'slip'
  const v = values as number[]
  return groupCheckSymbol(group, v.slice(0, DATA_PER_GROUP)) === v[DATA_PER_GROUP] ? 'ok' : 'slip'
}

export type RecoveryKeyCheck =
  | { ok: true; hexKey: string }
  | {
      ok: false
      /** Nothing typed, a character the sheet never uses, the wrong length, a group that fails its check, or the whole key failing. */
      reason: 'empty' | 'not_on_sheet' | 'length' | 'group' | 'whole'
      /** The group to look at, counting from 1. */
      group: number | null
      message: string
    }

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth']

/** The key typed from the sheet, in any spacing: the 64-hex key, or which group to look at again. */
export function parseRecoveryKey(typed: string): RecoveryKeyCheck {
  const text = normaliseRecoveryText(typed)
  if (!text) return { ok: false, reason: 'empty', group: null, message: 'Type the key from the recovery sheet: 13 groups of 5 characters.' }
  const bad = Array.from(text).findIndex((ch) => recoverySymbol(ch) === null)
  if (bad >= 0) {
    const group = Math.min(RECOVERY_GROUPS, Math.floor(bad / RECOVERY_GROUP_LENGTH) + 1)
    return { ok: false, reason: 'not_on_sheet', group, message: `“${text[bad]}” isn’t used on the recovery sheet. Check group ${group} against the sheet.` }
  }
  // Every complete group is checked first, so a missing or extra character is named where it happened.
  const complete = Math.min(RECOVERY_GROUPS, Math.floor(text.length / RECOVERY_GROUP_LENGTH))
  for (let g = 1; g <= complete; g++) {
    if (checkRecoveryGroup(g, text.slice((g - 1) * RECOVERY_GROUP_LENGTH, g * RECOVERY_GROUP_LENGTH)) !== 'ok') {
      return {
        ok: false,
        reason: 'group',
        group: g,
        message: `There’s a typing slip in group ${g} (the ${ORDINAL[g - 1]} group). Check its five characters against the sheet.`
      }
    }
  }
  if (text.length !== RECOVERY_KEY_LENGTH) {
    const groups = Math.floor(text.length / RECOVERY_GROUP_LENGTH)
    const extra = text.length % RECOVERY_GROUP_LENGTH
    const typedWords = `${groups} group${groups === 1 ? '' : 's'}${extra ? ` and ${extra} character${extra === 1 ? '' : 's'}` : ''}`
    return {
      ok: false,
      reason: 'length',
      group: text.length < RECOVERY_KEY_LENGTH ? Math.min(RECOVERY_GROUPS, groups + 1) : RECOVERY_GROUPS,
      message:
        text.length < RECOVERY_KEY_LENGTH
          ? `The key is 13 groups of 5 characters; ${typedWords} typed so far.`
          : 'The key is 13 groups of 5 characters, and more than that has been typed. Check nothing was typed twice.'
    }
  }
  const symbols: number[] = []
  for (let g = 0; g < RECOVERY_GROUPS; g++) {
    for (let i = 0; i < DATA_PER_GROUP; i++) symbols.push(recoverySymbol(text[g * RECOVERY_GROUP_LENGTH + i]) as number)
  }
  const bits: number[] = []
  for (const s of symbols) for (let i = 4; i >= 0; i--) bits.push((s >> i) & 1)
  const bytes: number[] = []
  for (let i = 0; i < KEY_BYTES * 8; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    bytes.push(b)
  }
  const check = (bits[256] << 3) | (bits[257] << 2) | (bits[258] << 1) | bits[259]
  if (check !== wholeKeyCheck(bytes)) {
    return {
      ok: false,
      reason: 'whole',
      group: null,
      message: 'Each group looks right, but the key as a whole doesn’t. Check the groups are typed in the order they are numbered on the sheet.'
    }
  }
  return { ok: true, hexKey: bytes.map((b) => b.toString(16).padStart(2, '0')).join('') }
}

/** A fingerprint as the sheet prints it ('4415-DECD'). */
export function isFingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(value)
}
