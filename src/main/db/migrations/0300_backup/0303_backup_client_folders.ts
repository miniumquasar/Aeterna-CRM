/**
 * What each backup holds of the client folders (block 11B;
 * docs/08_Client_Files_Messages_Onboarding.md §5.6; docs/05_Schema.md
 * §6.11.2), for the list of backups:
 *
 *  - client_folders: `included` (every file in them that could be read),
 *    `unreachable` (their place couldn't be reached, so the backup was made
 *    without them), `no_room` (the backup folder's drive hadn't room for
 *    them, so again without them) or `none` (no place is chosen for them, or
 *    they are switched off).
 *  - client_files, client_files_bytes: how many of their files the backup
 *    holds, and their size.
 *  - client_files_missing: how many files and folders couldn't be read.
 *
 * Every backup already in the list holds none of them, and says so. The
 * columns are added in place: nothing is rebuilt.
 */
import type { Migration } from '../../migrate'

export const migration0303BackupClientFolders: Migration = {
  id: '0303_backup_client_folders',
  up(db) {
    db.exec(`
ALTER TABLE backups ADD COLUMN client_folders TEXT NOT NULL DEFAULT 'none' CHECK (client_folders IN ('none', 'included', 'unreachable', 'no_room'));
ALTER TABLE backups ADD COLUMN client_files INTEGER NOT NULL DEFAULT 0 CHECK (client_files >= 0);
ALTER TABLE backups ADD COLUMN client_files_bytes INTEGER NOT NULL DEFAULT 0 CHECK (client_files_bytes >= 0);
ALTER TABLE backups ADD COLUMN client_files_missing INTEGER NOT NULL DEFAULT 0 CHECK (client_files_missing >= 0);
`)
  }
}
