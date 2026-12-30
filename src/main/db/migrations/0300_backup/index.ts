/**
 * Migrations for the backup (and system) domain: ids 0300 to 0399 ('0300_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0301Backups } from './0301_backups'
import { migration0302InstantShape } from './0302_instant_shape'
import { migration0303BackupClientFolders } from './0303_backup_client_folders'

export const backupMigrations: readonly Migration[] = [migration0301Backups, migration0302InstantShape, migration0303BackupClientFolders]
