/**
 * The practice's mailboxes (block 11D, 08 §7; OD-150): what each is signed in
 * to with, how far each of its two folders has been read, and what a message
 * that came from one says of itself besides its text. Described in
 * docs/05_Schema.md §6.7.14 to §6.7.16.
 *
 * A mailbox's password is sealed with the field keys. Its folders go with it.
 * A message stays when its mailbox goes: it is the practice's, and says no
 * longer where it came from. `answers_id` is the message of the practice's own
 * that an incoming one answers.
 *
 * `message_files.part` tells the email itself, kept as it came, from the files
 * that came with it. `communication_files` has what went out with a message
 * that was sent.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, dateCheck, encryptedCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const SECURITIES = ['tls', 'starttls'] as const
const ROLES = ['inbox', 'sent'] as const
const WAITS = ['unknown', 'several', 'folder', 'too_large', 'unreadable'] as const
const PARTS = ['file', 'email'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const MAILBOXES_INSTANTS = ['last_checked_at', 'last_read_at', 'created_at', 'updated_at'] as const
export const MAILBOX_FOLDERS_INSTANTS = ['created_at', 'updated_at'] as const
export const COMMUNICATION_FILES_INSTANTS = ['created_at'] as const

export const migration1502Mailboxes: Migration = {
  id: '1502_mailboxes',
  up(db) {
    db.exec(`
CREATE TABLE mailboxes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- The address it is for: a message from it to itself, or between two of the practice's, is nobody's enquiry.
  address TEXT NOT NULL CHECK (length(trim(address)) > 0),
  host TEXT NOT NULL CHECK (length(trim(host)) > 0),
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  security TEXT NOT NULL CHECK (security IN (${list(SECURITIES)})),
  username TEXT NOT NULL CHECK (length(trim(username)) > 0),
  password_enc TEXT NOT NULL ${encryptedCheck('password_enc')},
  -- Whether its Sent folder is read too.
  reads_sent INTEGER NOT NULL DEFAULT 1 ${boolCheck('reads_sent')},
  -- Nothing sent before this day is read.
  read_from TEXT NOT NULL ${dateCheck('read_from')},
  paused INTEGER NOT NULL DEFAULT 0 ${boolCheck('paused')},
  last_checked_at TEXT,
  -- When it was last read to the end.
  last_read_at TEXT,
  -- What went wrong at the last check, in words; NULL when nothing did.
  problem TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
) STRICT;
CREATE UNIQUE INDEX mailboxes_account ON mailboxes(lower(host), lower(username));
CREATE INDEX mailboxes_created_by ON mailboxes(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX mailboxes_updated_by ON mailboxes(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('mailboxes', MAILBOXES_INSTANTS)}
CREATE TABLE mailbox_folders (
  id INTEGER PRIMARY KEY,
  mailbox_id INTEGER NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (${list(ROLES)})),
  -- Its name on the server.
  path TEXT NOT NULL CHECK (length(path) > 0),
  -- While this is the same, last_uid still means what it did; a server that has numbered its messages anew gives another.
  uid_validity TEXT NOT NULL CHECK (length(uid_validity) > 0),
  last_uid INTEGER NOT NULL DEFAULT 0 CHECK (last_uid >= 0),
  ${TIMESTAMPS}
) STRICT;
CREATE UNIQUE INDEX mailbox_folders_role ON mailbox_folders(mailbox_id, role);
${instantTriggers('mailbox_folders', MAILBOX_FOLDERS_INSTANTS)}
CREATE TABLE communication_files (
  id INTEGER PRIMARY KEY,
  communication_id INTEGER NOT NULL REFERENCES communications(id) ON DELETE CASCADE,
  -- The file it was, while the app still has it; its name stays either way.
  client_file_id INTEGER REFERENCES client_files(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  part TEXT NOT NULL DEFAULT 'file' CHECK (part IN (${list(PARTS)})),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX communication_files_communication ON communication_files(communication_id);
CREATE INDEX communication_files_client_file ON communication_files(client_file_id) WHERE client_file_id IS NOT NULL;
${instantTriggers('communication_files', COMMUNICATION_FILES_INSTANTS)}
ALTER TABLE messages ADD COLUMN mailbox_id INTEGER REFERENCES mailboxes(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN answers_id INTEGER REFERENCES communications(id) ON DELETE SET NULL;
-- Why the app didn't file it by itself; NULL for one added by hand.
ALTER TABLE messages ADD COLUMN waits_for TEXT CHECK (waits_for IS NULL OR waits_for IN (${list(WAITS)}));
CREATE INDEX messages_mailbox ON messages(mailbox_id) WHERE mailbox_id IS NOT NULL;
CREATE INDEX messages_answers ON messages(answers_id) WHERE answers_id IS NOT NULL;
ALTER TABLE message_files ADD COLUMN part TEXT NOT NULL DEFAULT 'file' CHECK (part IN (${list(PARTS)}));
-- What an answer names; a message id is looked for by itself.
CREATE INDEX communications_message ON communications(message_id) WHERE message_id IS NOT NULL;`)
  }
}
