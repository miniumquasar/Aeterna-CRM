/**
 * Held messages, their files and their senders (block 11C; OD-151;
 * docs/08_Client_Files_Messages_Onboarding.md §6; docs/05_Schema.md §6.7.11
 * to §6.7.13): the messages domain's first tables.
 *
 *  - messages: a message from a sender the app could not place. While it is
 *    `held` it has its sender, its text and the day it is deleted if nobody
 *    acts. Once `filed` it names the client or the enquiry it was attached to
 *    and the entry that has its text, which is then kept there alone.
 *    `dismissed`, by a person or by its day, it keeps nothing but its channel,
 *    how it came and its outside id, so that reading the same mailbox again
 *    doesn't bring it back.
 *  - message_files: each file that came with a message: encrypted in the
 *    documents folder's `.held` while it is `held`, or `kept` with an enquiry until
 *    that is a client; `filed` in a folder or as a stored document; or
 *    `refused`, a program or a script, which is named and never given out.
 *  - message_senders: what to do with a sender's next message: offer the
 *    client they were remembered for first, or, `blocked`, not store it, and
 *    only count it.
 *
 * The CHECKs hold what a single row can hold: a held or filed message has a
 * sender and its key; a held one has its day and no decision; a filed one
 * names a client or an enquiry and has no text left; a dismissed one has no
 * sender, subject, text, time or owner; a decision has its time exactly when
 * a message is no longer held. A file kept with an enquiry has the category
 * it is to be stored under. A remembered sender names a client and a blocked
 * one doesn't. What needs other rows or the disk is the messages domain's
 * code.
 *
 * Keys: `client_id` and `enquiry_id` are CASCADE, so what was attached to a
 * client or an enquiry goes with it, and `message_files.message_id` is too;
 * the encrypted files on the disk are the domain's to remove. The keys to the
 * entry that has the text, to the file it became and to `users` are SET NULL.
 * Every key has an index led by it. Each table makes its own pair of instant
 * triggers (OD-9). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const CHANNELS = ['email', 'whatsapp'] as const
const DIRECTIONS = ['outgoing', 'incoming'] as const
const STATES = ['held', 'filed', 'dismissed'] as const
const SOURCES = ['hand', 'mailbox', 'whatsapp'] as const
const FILE_STATES = ['held', 'kept', 'filed', 'refused'] as const
const CATEGORIES = ['general', 'accounts', 'tax', 'vat', 'payroll', 'companies_house', 'identity', 'engagement', 'correspondence', 'bank', 'other'] as const
const RULES = ['client', 'blocked'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const MESSAGES_INSTANTS = ['sent_at', 'decided_at', 'created_at', 'updated_at'] as const
export const MESSAGE_FILES_INSTANTS = ['created_at', 'updated_at'] as const
export const MESSAGE_SENDERS_INSTANTS = ['created_at', 'updated_at'] as const

export const migration1501Messages: Migration = {
  id: '1501_messages',
  up(db) {
    db.exec(`
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN (${list(CHANNELS)})),
  direction TEXT NOT NULL DEFAULT 'incoming' CHECK (direction IN (${list(DIRECTIONS)})),
  state TEXT NOT NULL DEFAULT 'held' CHECK (state IN (${list(STATES)})),
  -- How the app came by it.
  source TEXT NOT NULL DEFAULT 'hand' CHECK (source IN (${list(SOURCES)})),
  -- The email's Message-ID, or WhatsApp's own; NULL for one added by hand.
  outside_id TEXT CHECK (outside_id IS NULL OR length(trim(outside_id)) > 0),
  sender_name TEXT,
  -- The address or the number, as it came.
  sender_address TEXT,
  -- What matching, remembering and blocking go by: senderKey().
  sender_key TEXT,
  subject TEXT,
  -- Plain text, while it is held.
  body TEXT,
  sent_at TEXT,
  -- The day it is deleted if nobody acts.
  delete_on TEXT ${dateCheck('delete_on')},
  -- Whom it was attached to.
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  enquiry_id INTEGER REFERENCES enquiries(id) ON DELETE CASCADE,
  -- The entry that has its text now.
  communication_id INTEGER REFERENCES communications(id) ON DELETE SET NULL,
  enquiry_entry_id INTEGER REFERENCES enquiry_entries(id) ON DELETE SET NULL,
  decided_at TEXT,
  -- NULL when its day decided it.
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  CHECK (state = 'dismissed' OR (length(trim(sender_address)) > 0 AND length(trim(sender_key)) > 0) IS 1),
  CHECK ((state = 'held') = (delete_on IS NOT NULL)),
  CHECK ((state = 'held') = (decided_at IS NULL)),
  CHECK (state <> 'held' OR (client_id IS NULL AND enquiry_id IS NULL AND decided_by IS NULL)),
  CHECK (state <> 'filed' OR ((client_id IS NOT NULL OR enquiry_id IS NOT NULL) AND body IS NULL)),
  CHECK (state <> 'dismissed' OR (
    sender_name IS NULL AND sender_address IS NULL AND sender_key IS NULL AND subject IS NULL AND body IS NULL AND sent_at IS NULL
    AND client_id IS NULL AND enquiry_id IS NULL AND communication_id IS NULL AND enquiry_entry_id IS NULL
  ))
) STRICT;
-- One outside id is held once for its channel, whatever became of the message.
CREATE UNIQUE INDEX messages_outside ON messages(channel, outside_id) WHERE outside_id IS NOT NULL;
CREATE INDEX messages_held ON messages(sent_at) WHERE state = 'held';
CREATE INDEX messages_delete ON messages(delete_on) WHERE delete_on IS NOT NULL;
CREATE INDEX messages_sender ON messages(channel, sender_key) WHERE state = 'held';
CREATE INDEX messages_client ON messages(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX messages_enquiry ON messages(enquiry_id) WHERE enquiry_id IS NOT NULL;
CREATE INDEX messages_communication ON messages(communication_id) WHERE communication_id IS NOT NULL;
CREATE INDEX messages_enquiry_entry ON messages(enquiry_entry_id) WHERE enquiry_entry_id IS NOT NULL;
CREATE INDEX messages_decided_by ON messages(decided_by) WHERE decided_by IS NOT NULL;
${instantTriggers('messages', MESSAGES_INSTANTS)}
CREATE TABLE message_files (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  -- As it came, made safe: one part of a path.
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0 AND instr(file_name, '/') = 0),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL DEFAULT 'held' CHECK (state IN (${list(FILE_STATES)})),
  -- What a file kept with an enquiry is to be stored under once that is a client.
  category TEXT CHECK (category IS NULL OR category IN (${list(CATEGORIES)})),
  -- The file's record in the folder it was put in, or its sealed one.
  client_file_id INTEGER REFERENCES client_files(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (state <> 'kept' OR category IS NOT NULL),
  CHECK (client_file_id IS NULL OR state = 'filed')
) STRICT;
CREATE INDEX message_files_message ON message_files(message_id);
CREATE INDEX message_files_client_file ON message_files(client_file_id) WHERE client_file_id IS NOT NULL;
CREATE INDEX message_files_created_by ON message_files(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX message_files_updated_by ON message_files(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('message_files', MESSAGE_FILES_INSTANTS)}
CREATE TABLE message_senders (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN (${list(CHANNELS)})),
  sender_key TEXT NOT NULL CHECK (length(trim(sender_key)) > 0),
  -- The address or the number as it was written, for the list a person reads.
  shown_as TEXT NOT NULL CHECK (length(trim(shown_as)) > 0),
  rule TEXT NOT NULL CHECK (rule IN (${list(RULES)})),
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  -- Messages of a blocked sender that were not stored.
  turned_away INTEGER NOT NULL DEFAULT 0 CHECK (turned_away >= 0),
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((rule = 'client') = (client_id IS NOT NULL)),
  CHECK (turned_away = 0 OR rule = 'blocked')
) STRICT;
CREATE UNIQUE INDEX message_senders_key ON message_senders(channel, sender_key);
CREATE INDEX message_senders_client ON message_senders(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX message_senders_created_by ON message_senders(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX message_senders_updated_by ON message_senders(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('message_senders', MESSAGE_SENDERS_INSTANTS)}`)
  }
}
