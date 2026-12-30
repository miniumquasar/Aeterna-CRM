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
 * caught as it is typed and its group named. The codec is in
 * src/shared/domain/recovery.ts, imported from there by both sides, so the
 * screens check as you type and the main process checks again.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type * from '../domain/recovery'

// ── Backups ─────────────────────────────────────────────────────────────────

export type BackupKind = 'automatic' | 'manual'

/** What a backup holds of the client folders: every file in them that could be read; nothing, because their place couldn't be reached or there was no room for them; or nothing, because there are none. */
export const BACKUP_CLIENT_FOLDERS = ['none', 'included', 'unreachable', 'no_room'] as const
export type BackupClientFolders = (typeof BACKUP_CLIENT_FOLDERS)[number]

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
  /** What it holds of the client folders, and how many of their files; `missing` couldn't be read when it was made. */
  clientFolders: { state: BackupClientFolders; files: number; missing: number }
  appVersion: string
  keyFingerprint: string
  /** Made with a key other than this PC's (restoring it needs that key's recovery sheet). */
  otherKey: boolean
  /** The file is still where it was saved (a drive may be unplugged). */
  present: boolean
  test: BackupTestResult | null
}

export type BackupActivityKind = 'backup' | 'test' | 'restore' | 'putBack' | 'tidy'

/** The job running now, for a progress bar. */
export interface BackupActivity {
  activity: BackupActivityKind
  /** database, documents, clientFolders, writing, checking, tidying */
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
  /** Files in the client folders that it holds. */
  clientFiles: number
  bytes: number
  /** This PC's own key opens it, so no key needs typing. */
  ownKey: boolean
}

export interface ChosenBackupFile {
  /** Stands for the file chosen; the path stays in the main process. Good for half an hour. */
  token: string
  summary: BackupFileSummary
}

/** A backup in the list by its id, or a file just chosen by its token. */
export type RestoreClientFoldersInput = BackupIdInput | { token: string }

export interface RestoreFileInput {
  token: string
  /** The key as typed from the recovery sheet; left out when this PC's own key opens the backup. */
  recoveryKey?: string | null
}

/** What putting a backup's client folders back came to, in files. */
export interface ClientFoldersPutBack {
  /** The files the backup holds. */
  expected: number
  /** Put back, those under a numbered name among them. */
  putBack: number
  /** Put back under a numbered name, because a different file has theirs. */
  numbered: number
  /** There already, with the same content. */
  alreadyThere: number
  /** Not in the documents folder beside the backup. */
  notInFolder: number
  damaged: number
  /** Not taken by the place: a name it can't have, or a file or a link in the way. */
  refused: number
  /** Left out on purpose, when any were: files of an enquiry that has since been erased, or is a client now (block 11C). */
  leftOut?: number
  /** Why it stopped before the end: the place went, or its drive is full. */
  stopped: 'gone' | 'full' | null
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
  /**
   * Partners, with their password confirmed: puts the client-folder files a backup holds back into the client folders this PC is
   * connected to. Nothing there is overwritten, moved or deleted. The backup is one in the list, or a file from backup.chooseFile.
   */
  'backup.restoreClientFolders': ChannelSpec<RestoreClientFoldersInput, ClientFoldersPutBack>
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
  'backup.restoreClientFolders': { kind: 'write', allowWhenReadOnly: true },
  'backup.cancelRestore': { kind: 'write', allowWhenReadOnly: true },
  'backup.restartToRestore': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },

  'recovery.status': { kind: 'read' },
  'recovery.savePdf': { kind: 'write', allowWhenReadOnly: true },
  'recovery.print': { kind: 'write', allowWhenReadOnly: true },

  'unlock.status': { kind: 'read', auth: 'public' },
  'unlock.submit': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'unlock.quit': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false }
} as const satisfies ChannelTable<BackupContract>
