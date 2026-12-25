/**
 * Client folders, the index of their files, and the scans that keep it (block
 * 11B; OD-147; docs/08_Client_Files_Messages_Onboarding.md §5.1, §5.2, §5.5,
 * §12.2; docs/05_Schema.md §6.7.4 to §6.7.6): the files domain's first
 * tables. They hold where a file is and what finds it again, never its
 * content, and no path outside the client-folders place: the place itself is
 * an id in `settings` and a path each PC keeps in its own folder
 * (docs/04_TRD.md §9.19).
 *
 *  - file_folders: one row for each client's folder in the place: its own
 *    name there, when the app made it (or adopted one already there), when a
 *    scan last saw it and when one first failed to find it. `kind` is
 *    `client`; `enquiry` waits for block 11C. A client has one folder, and two
 *    folders of a kind never share a name, whatever the case of its letters.
 *  - client_files: the index, one row for each file the app has seen in a
 *    folder: where it is inside the folder (`rel_path`, with / between its
 *    parts), its name, size and modified time, and what finds it again after
 *    a rename or a move outside the app: the operating system's file ID, then
 *    the SHA-256 of its content. A file is `present`, `missing` (a scan could
 *    not find it; its record, its tags and who added it are kept) or `sealed`
 *    (moved into the encrypted documents store, 08 §5.5: the row then names
 *    the stored document it became, and goes with it).
 *  - file_scans: one row for each scan of the folders: why it ran, when, what
 *    it found, whether it finished, and why it stopped if it did not. It
 *    names no client, no file and no path.
 *
 * The CHECKs hold what a single row can hold. A folder's name is one part of
 * a path: not blank, no slash of either kind, no leading dot. A file's path
 * has no empty part, no `.` or `..` part and no backslash, so a row can never
 * name a place outside its folder, and its name is the path's last part. A
 * fingerprint is 64 lower-case hex characters. A row has its stored document
 * exactly while it is sealed, and its missing time exactly while it is
 * missing. Among present files a path is held once in its folder (a partial
 * unique index), so a missing or sealed file's record never blocks a new file
 * of the same name. What needs the disk or other rows (that a path is inside
 * the place, that a folder's name starts with its client's code, which file a
 * renamed one is) is the files domain's code.
 *
 * Keys: `client_files.folder_id` and `client_files.added_by` take NO ACTION,
 * so a folder with files, and with it its client, and a person who added a
 * file are kept (05_Schema.md §4.3 rule 10; P11.19 registers the checks that
 * say so in words). A folder's own record belongs to its client and goes with
 * it (`file_folders.client_id` is CASCADE), so a client whose folder holds no
 * file's record can still be deleted; the folder on the disk is never touched.
 * `client_files.document_id` is CASCADE too: the stored document a sealed
 * file became takes its row with it. The other keys to `users` are SET NULL.
 * Every key has an index led by it, the keys to `users` and to `documents`
 * partial ones, so removing a person or a document never scans the table.
 * Each table makes its own pair of instant triggers (instantTriggers(),
 * OD-9). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const FOLDER_KINDS = ['client', 'enquiry'] as const
const FILE_STATES = ['present', 'missing', 'sealed'] as const
/** `app`: added through the app; `folder`: found by a scan; the others arrive with later blocks. */
const FILE_SOURCES = ['app', 'folder', 'email', 'whatsapp', 'scan', 'generated'] as const
const SCAN_CAUSES = ['startup', 'hourly', 'manual', 'change'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
const count = (column: string): string => `${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0)`
/** A backslash, written as its code so no SQL text holds one. */
const BACKSLASH = 'char(92)'

/** Each table's instants, for its own pair of triggers. */
export const FILE_FOLDERS_INSTANTS = ['made_at', 'seen_at', 'missing_since', 'created_at', 'updated_at'] as const
export const CLIENT_FILES_INSTANTS = ['modified_at', 'missing_since', 'last_seen_at', 'created_at', 'updated_at'] as const
export const FILE_SCANS_INSTANTS = ['started_at', 'finished_at', 'created_at', 'updated_at'] as const

export const migration1301ClientFiles: Migration = {
  id: '1301_client_files',
  up(db) {
    db.exec(`
CREATE TABLE file_folders (
  id INTEGER PRIMARY KEY,
  -- Whose folder it is: a client's, or (from block 11C) an enquiry's.
  kind TEXT NOT NULL DEFAULT 'client' CHECK (kind IN (${list(FOLDER_KINDS)})),
  -- The record goes with its client. A folder that still has files is kept by client_files.folder_id, and its client with it.
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  -- The folder's own name in the client-folders place: one part of a path.
  folder_name TEXT NOT NULL CHECK (
    length(trim(folder_name)) > 0
    AND instr(folder_name, '/') = 0
    AND instr(folder_name, ${BACKSLASH}) = 0
    AND substr(folder_name, 1, 1) <> '.'
  ),
  -- When the app made the folder, or adopted one already there; NULL until then.
  made_at TEXT,
  -- When a scan last found the folder.
  seen_at TEXT,
  -- When a scan first failed to find a folder that had been made.
  missing_since TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (kind <> 'client' OR client_id IS NOT NULL),
  CHECK (missing_since IS NULL OR made_at IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX file_folders_client ON file_folders(client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX file_folders_name ON file_folders(kind, folder_name COLLATE NOCASE);
CREATE INDEX file_folders_created_by ON file_folders(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX file_folders_updated_by ON file_folders(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('file_folders', FILE_FOLDERS_INSTANTS)}
CREATE TABLE client_files (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a folder with files is kept, and so is its client.
  folder_id INTEGER NOT NULL REFERENCES file_folders(id) ON DELETE NO ACTION,
  -- Where the file is inside its folder, with / between the parts: never an empty part, a . or .. part, or a backslash.
  rel_path TEXT NOT NULL CHECK (
    length(rel_path) > 0
    AND instr(rel_path, ${BACKSLASH}) = 0
    AND ('/' || rel_path || '/') NOT GLOB '*//*'
    AND ('/' || rel_path || '/') NOT GLOB '*/./*'
    AND ('/' || rel_path || '/') NOT GLOB '*/../*'
  ),
  -- The last part of rel_path.
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0 AND instr(file_name, '/') = 0),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  -- The file's own modified time when last seen.
  modified_at TEXT,
  -- '<device>:<file number>' from the operating system; NULL where it gives none.
  os_file_id TEXT CHECK (os_file_id IS NULL OR length(os_file_id) > 0),
  -- The SHA-256 of the content; NULL until it has been read.
  sha256 TEXT CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
  state TEXT NOT NULL DEFAULT 'present' CHECK (state IN (${list(FILE_STATES)})),
  -- When a scan first failed to find it.
  missing_since TEXT,
  source TEXT NOT NULL DEFAULT 'folder' CHECK (source IN (${list(FILE_SOURCES)})),
  -- The stored document a sealed file became; the row goes with it.
  document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  note TEXT,
  -- Who added it through the app; NULL for a file a scan found. No CASCADE: a person who added a file is kept.
  added_by INTEGER REFERENCES users(id) ON DELETE NO ACTION,
  -- When a scan last found it.
  last_seen_at TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (rel_path = file_name OR substr(rel_path, -(length(file_name) + 1)) = '/' || file_name),
  CHECK ((state = 'sealed') = (document_id IS NOT NULL)),
  CHECK ((state = 'missing') = (missing_since IS NOT NULL))
) STRICT;
-- Among present files a path is held once in its folder; a missing or sealed file's record blocks no new file.
CREATE UNIQUE INDEX client_files_place ON client_files(folder_id, rel_path) WHERE state = 'present';
CREATE INDEX client_files_folder ON client_files(folder_id, state);
CREATE INDEX client_files_file_id ON client_files(os_file_id) WHERE os_file_id IS NOT NULL;
CREATE INDEX client_files_sha ON client_files(sha256) WHERE sha256 IS NOT NULL;
CREATE INDEX client_files_document ON client_files(document_id) WHERE document_id IS NOT NULL;
CREATE INDEX client_files_added_by ON client_files(added_by) WHERE added_by IS NOT NULL;
CREATE INDEX client_files_created_by ON client_files(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX client_files_updated_by ON client_files(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('client_files', CLIENT_FILES_INSTANTS)}
CREATE TABLE file_scans (
  id INTEGER PRIMARY KEY,
  cause TEXT NOT NULL CHECK (cause IN (${list(SCAN_CAUSES)})),
  started_at TEXT NOT NULL,
  -- NULL while it runs, and for a run that was cut short.
  finished_at TEXT,
  -- 0 when files were left for the next run.
  complete INTEGER NOT NULL DEFAULT 0 ${boolCheck('complete')},
  -- Client folders walked, and files found in them.
  ${count('folders')},
  ${count('files')},
  ${count('added')},
  ${count('changed')},
  -- Renamed or moved, found again by file ID or fingerprint.
  ${count('moved')},
  ${count('missing')},
  -- Missing files found again.
  ${count('back')},
  -- New files not yet read when the time ran out.
  ${count('left_over')},
  -- Why it stopped, in words, without a path.
  problem TEXT,
  -- The computer that ran it.
  pc_name TEXT,
  -- Who pressed Scan now; NULL for a job's run.
  started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  CHECK (finished_at IS NULL OR finished_at >= started_at),
  CHECK (complete = 0 OR finished_at IS NOT NULL),
  CHECK (started_by IS NULL OR cause = 'manual')
) STRICT;
CREATE INDEX file_scans_started ON file_scans(started_at);
CREATE INDEX file_scans_started_by ON file_scans(started_by) WHERE started_by IS NOT NULL;
${instantTriggers('file_scans', FILE_SCANS_INSTANTS)}`)
  }
}
