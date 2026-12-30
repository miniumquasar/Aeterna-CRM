/**
 * What a backup change makes stale. A file of its own because the restore
 * dialog, which sign-in opens, needs the list as the app starts: taken from
 * Settings → Backups, it brought that whole section into the first file the
 * app loads (docs/04_TRD.md §12.7).
 */
import type { Channel } from '@shared/ipc/contract'

/** The overview, the list, and the database status banner's backup line. */
export const BACKUP_QUERIES: readonly Channel[] = ['backup.status', 'backup.list', 'system.databaseStatus']
