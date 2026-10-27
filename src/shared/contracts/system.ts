/**
 * System: health checks and facts about this copy of the app, the database
 * status banner, crash reports kept on this PC, and opening the data folder.
 * Owned by the backup domain (docs/DOMAINS.md).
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

export interface SystemContract {
  'system.ping': ChannelSpec<void, Pong>
  'system.info': ChannelSpec<void, SystemInfo>
  /** The database status banner: locked, not saving, start-up notices and backups that need a look. */
  'system.databaseStatus': ChannelSpec<void, DatabaseStatus>
  /** Partners and managers: opens the data folder in Explorer. */
  'system.openDataFolder': ChannelSpec<void, { opened: true }>
  /** Partners and managers: the crash reports saved on this PC, for support. */
  'system.crashReports': ChannelSpec<void, CrashReports>
}

export const systemChannels = {
  'system.ping': { kind: 'read', auth: 'public' },
  'system.info': { kind: 'read', auth: 'public' },
  'system.databaseStatus': { kind: 'read' },
  'system.openDataFolder': { kind: 'read' },
  'system.crashReports': { kind: 'read' }
} as const satisfies ChannelTable<SystemContract>
