/**
 * Group reminders, and emails that came back (block 11E, 08 §7.5; OD-152,
 * OD-153). Described in docs/05_Schema.md §6.7.17 to §6.7.20.
 *
 * A group message has the text as it was written, with its merge fields, and
 * the group it was for. Each client's has the text they get until it has
 * gone; then their conversation has it, and this row says what became of it.
 *
 * A client who takes none has a row of their own, so that no table of the
 * clients domain changes.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const CHANNELS = ['email', 'whatsapp'] as const
const STATES = ['sending', 'paused', 'done', 'stopped'] as const
const PAUSED_FOR = ['person', 'closed', 'failing', 'not_ready', 'sender'] as const
const ITEM_STATES = ['waiting', 'sending', 'sent', 'failed', 'unsure', 'left_out'] as const
const LEFT_OUT_FOR = ['by_hand', 'takes_none', 'no_address', 'not_filled', 'not_current', 'stopped'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const GROUP_MESSAGES_INSTANTS = ['started_at', 'finished_at', 'created_at', 'updated_at'] as const
export const GROUP_MESSAGE_CLIENTS_INSTANTS = ['tried_at', 'created_at', 'updated_at'] as const
export const GROUP_OPT_OUTS_INSTANTS = ['created_at', 'updated_at'] as const
export const COMMUNICATION_RETURNS_INSTANTS = ['returned_at', 'created_at'] as const

export const migration1503GroupMessages: Migration = {
  id: '1503_group_messages',
  up(db) {
    db.exec(`
CREATE TABLE group_messages (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL DEFAULT 'email' CHECK (channel IN (${list(CHANNELS)})),
  -- What it is called in the list: its template's name, or its subject.
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  template_key TEXT,
  subject TEXT,
  body TEXT NOT NULL CHECK (length(trim(body)) > 0),
  -- The group it was for, as JSON: the filter a person chose.
  chosen TEXT NOT NULL CHECK (json_valid(chosen)),
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN (${list(STATES)})),
  paused_for TEXT CHECK (paused_for IS NULL OR paused_for IN (${list(PAUSED_FOR)})),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((paused_for IS NOT NULL) = (state = 'paused')),
  CHECK ((finished_at IS NOT NULL) = (state IN ('done', 'stopped')))
) STRICT;
CREATE INDEX group_messages_open ON group_messages(started_at) WHERE state IN ('sending', 'paused');
CREATE INDEX group_messages_created_by ON group_messages(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX group_messages_updated_by ON group_messages(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('group_messages', GROUP_MESSAGES_INSTANTS)}
CREATE TABLE group_message_clients (
  id INTEGER PRIMARY KEY,
  group_message_id INTEGER NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- Where it goes; NULL for one left out because there is no address.
  address TEXT,
  -- What they get, filled in from their record, for as long as it may still be sent.
  subject TEXT,
  body TEXT,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN (${list(ITEM_STATES)})),
  left_out_for TEXT CHECK (left_out_for IS NULL OR left_out_for IN (${list(LEFT_OUT_FOR)})),
  -- Why it couldn't be sent, in words.
  problem TEXT,
  tried_at TEXT,
  communication_id INTEGER REFERENCES communications(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  CHECK ((left_out_for IS NOT NULL) = (state = 'left_out')),
  -- While its turn is still to come it has somewhere to go and something to say.
  CHECK ((state IN ('waiting', 'sending')) <= (address IS NOT NULL AND body IS NOT NULL)),
  CHECK (state IN ('waiting', 'sending', 'failed') OR body IS NULL)
) STRICT;
CREATE UNIQUE INDEX group_message_clients_once ON group_message_clients(group_message_id, client_id);
CREATE INDEX group_message_clients_client ON group_message_clients(client_id);
CREATE INDEX group_message_clients_communication ON group_message_clients(communication_id) WHERE communication_id IS NOT NULL;
${instantTriggers('group_message_clients', GROUP_MESSAGE_CLIENTS_INSTANTS)}
CREATE TABLE group_opt_outs (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX group_opt_outs_created_by ON group_opt_outs(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX group_opt_outs_updated_by ON group_opt_outs(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('group_opt_outs', GROUP_OPT_OUTS_INSTANTS)}
CREATE TABLE communication_returns (
  id INTEGER PRIMARY KEY,
  communication_id INTEGER NOT NULL UNIQUE REFERENCES communications(id) ON DELETE CASCADE,
  returned_at TEXT NOT NULL,
  -- Whom it didn't reach, where the report says so.
  address TEXT,
  -- Why, in the words the mail server gave.
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
${instantTriggers('communication_returns', COMMUNICATION_RETURNS_INSTANTS)}`)
  }
}
