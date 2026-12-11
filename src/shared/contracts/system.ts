/**
 * System: health checks and facts about this copy of the app, the database
 * status banner, crash reports kept on this PC, opening the data folder, where
 * that folder is, and, during setup, making or opening the practice in a
 * shared network folder (07 §60.3). Owned by the backup domain (docs/DOMAINS.md).
 *
 * Changing the data's way or place later goes through backup and restore,
 * never a move of the folder (OD-105): there is no `data.relocate`, and
 * **Open the folder** is `system.openDataFolder`.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export interface Pong {
  pong: true
  /** When the main process answered, ISO 8601 UTC. */
  at: string
}

export interface SystemInfo {
  productName: string
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
  /** True in an installed copy; false when run from source. */
  packaged: boolean
  /** The folder holding the database, documents, backups and logs. */
  dataFolder: string
  /** The firm the licence names, or null on the trial or before a licence is entered. */
  licenceHolder: string | null
}

/** A notice from this start (a damaged database set aside, a restore swapped in, data from an earlier build). */
export interface StatusNotice {
  /** Stable for the run, so a dismissed notice stays dismissed until the next start. */
  id: string
  level: 'info' | 'warning'
  message: string
  at: string
}

/**
 * ok          nothing to say
 * locked      another program holds the database, so changes can't be saved just now
 * not_saving  the data folder can't be written to, or its drive is full
 * low_space   the data folder's drive is running low on space
 */
export type DatabaseHealth = 'ok' | 'locked' | 'not_saving' | 'low_space'

export interface DatabaseStatus {
  health: DatabaseHealth
  /** A plain sentence for the banner when health isn't 'ok'. */
  healthMessage: string | null
  /** Free space on the data folder's drive, in bytes (null when it can't be read). */
  freeBytes: number | null
  notices: StatusNotice[]
  /** For partners and managers: the backups need a look (the last automatic one failed, none for days, the folder unplugged). */
  backup: { problem: string } | null
  checkedAt: string
}

export interface CrashReportSummary {
  at: string
  /** main: the main process stopped on an error; page: the window's page process stopped. */
  kind: 'main' | 'page'
  summary: string
}

export interface CrashReports {
  /** Where they are kept (never sent anywhere). */
  folder: string
  count: number
  /** The newest, newest first. */
  latest: CrashReportSummary[]
}

/** Where the page's error was caught: a screen's error boundary, the window's `error` event, or a promise nobody handled. */
export const RENDERER_ERROR_KINDS = ['boundary', 'error', 'unhandledrejection'] as const
export type RendererErrorKind = (typeof RENDERER_ERROR_KINDS)[number]

/**
 * An error in the window's page, sent to be saved as a crash report on this
 * PC. These four fields are the whole of it: anything else is refused, so a
 * screen can't attach a record or a form's values. The saved report is cut to
 * RENDERER_ERROR_MAX_BYTES.
 */
export interface RendererErrorReport {
  kind: RendererErrorKind
  /** The error's message. */
  message: string
  stack?: string
  /** The screen's path (`/clients/12`); anything after `?` or `#` is dropped. */
  route?: string
}

/** The longest saved report of a page's error, in bytes of UTF-8. */
export const RENDERER_ERROR_MAX_BYTES = 8192
/** How many of them are saved in any one minute; the rest are dropped. */
export const RENDERER_ERRORS_A_MINUTE = 20

// ── Where the data folder is (07 §15.6, §60.3) ─────────────────────────────

/**
 * local    on this PC (another of its drives included)
 * network  a shared network folder: a UNC path or a mapped network drive
 */
export type DataFolderKind = 'local' | 'network'

export interface DataFolderLocation {
  /** The folder holding the database, documents and backups. */
  root: string
  kind: DataFolderKind
}

/** new: make a new practice in an empty folder. open: open the practice whose `aeterna.db` is already in the folder. */
export type NetworkFolderPurpose = 'new' | 'open'

export interface ChooseNetworkFolderInput {
  purpose: NetworkFolderPurpose
  /** From an earlier `mismatch` answer, good for half an hour: that folder is used and no chooser is shown. */
  token?: string
}

/**
 * sync_folder   a folder a sync program keeps (OneDrive, Dropbox and the like); offered for backups instead (07 §40.2)
 * local_folder  a folder on this PC, not a shared network folder
 * not_writable  the folder can't be written to
 * in_use        another PC holds the practice's data in the folder (its lock, or a fresh lease)
 */
export type NetworkFolderRefusal = 'sync_folder' | 'local_folder' | 'not_writable' | 'in_use'

/**
 * restarting  the pointer names the folder (`root`, a mapped drive as the share's UNC path), and the app restarts to use it
 * mismatch    the folder doesn't match the purpose: `holdsPractice` says whether a practice's data is in it; call again
 *             with `token` and the other purpose to go on. Nothing is written.
 * refused     the folder can't be used; `message` says why in a plain sentence. Nothing is written.
 */
export type NetworkFolderChoice =
  | { outcome: 'restarting'; root: string }
  | { outcome: 'mismatch'; token: string; holdsPractice: boolean; root: string }
  | { outcome: 'refused'; reason: NetworkFolderRefusal; message: string }

// ── A Mac's own (block 9I) ─────────────────────────────────────────────────

/** Secure typing (P9.73n, M-032): on while a field marked for it has the cursor. */
export interface SecureEntryInput {
  on: boolean
}

/** The dot in the window's close button (P9.73n, M-097): there are unsaved changes. */
export interface DocumentEditedInput {
  edited: boolean
}

/**
 * Removing AETERNA from this Mac (P9.73n, M-187): what is deleted, once the
 * app has closed the database, just before it quits; what stays (the backup
 * folders); and what only the person can remove (the app, the Keychain item).
 */
export interface RemoveThisMacResult {
  removing: string[]
  kept: string[]
  leftForYou: string[]
}

export interface SystemContract {
  'system.ping': ChannelSpec<void, Pong>
  'system.info': ChannelSpec<void, SystemInfo>
  /** The database status banner: locked, not saving, start-up notices and backups that need a look. */
  'system.databaseStatus': ChannelSpec<void, DatabaseStatus>
  /** Partners and managers: opens the data folder in Explorer. */
  'system.openDataFolder': ChannelSpec<void, { opened: true }>
  /** Partners and managers: the crash reports saved on this PC, for support. */
  'system.crashReports': ChannelSpec<void, CrashReports>
  /** The page reports an error of its own; saved as a 'page' crash report. `saved` is false when it was dropped (too many in a minute, or nowhere to write). */
  'system.reportRendererError': ChannelSpec<RendererErrorReport, { saved: boolean }>
  /** Where the data folder is, and whether it is on this PC or in a shared network folder. Works signed out. */
  'data.location': ChannelSpec<void, DataFolderLocation>
  /**
   * During setup only (no person on record and no firm saved): make a new practice in a shared network folder, or
   * open the one there, then restart. Shows the system's folder chooser unless `token` names the folder; null when
   * the chooser was cancelled. Writes the pointer (`data-location.json`), a file outside the database, and no row.
   */
  'data.chooseNetworkFolder': ChannelSpec<ChooseNetworkFolderInput, NetworkFolderChoice | null>
  /**
   * A Mac only (P9.73n, M-032): turns the Mac's Secure Keyboard Entry on while
   * a field marked for it (a password, a recovery key) has the cursor, and
   * off after; off too when the window loses focus. Works signed out (the
   * sign-in screen uses it). Elsewhere it answers `on: false` and calls
   * nothing. Stores nothing.
   */
  'system.secureEntry': ChannelSpec<SecureEntryInput, { on: boolean }>
  /**
   * A Mac only (P9.73n, M-097): the dot in the calling window's close button,
   * set from the unsaved changes a screen keeps. Elsewhere it answers
   * `edited: false` and calls nothing. Stores nothing.
   */
  'system.documentEdited': ChannelSpec<DocumentEditedInput, { edited: boolean }>
  /**
   * A Mac only (P9.73n, M-187): partners, having entered the password again
   * in the last few minutes, with a backup made in the last hour; refused for
   * a network data folder or while another computer has it open. Records one
   * audit entry, answers with what goes, then closes the database, deletes
   * the data folder (its backups kept), the logs and the app's hidden files,
   * and quits (../../main/app/remove-data.ts). Refused as unavailable
   * anywhere else, before anything is looked at.
   */
  'system.removeThisMac': ChannelSpec<void, RemoveThisMacResult>
}

export const systemChannels = {
  'system.ping': { kind: 'read', auth: 'public' },
  'system.info': { kind: 'read', auth: 'public' },
  'system.databaseStatus': { kind: 'read' },
  'system.openDataFolder': { kind: 'read' },
  'system.crashReports': { kind: 'read' },
  'system.reportRendererError': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'data.location': { kind: 'read', auth: 'public' },
  'data.chooseNetworkFolder': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'system.secureEntry': { kind: 'read', auth: 'public' },
  'system.documentEdited': { kind: 'read' },
  // It deletes the practice's data from this Mac: a write, so the read-only gate and the audit check apply.
  'system.removeThisMac': { kind: 'write' }
} as const satisfies ChannelTable<SystemContract>
