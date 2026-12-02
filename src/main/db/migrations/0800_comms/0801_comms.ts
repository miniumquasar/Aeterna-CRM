/**
 * The comms domain's tables:
 *
 *  - communications: one client's conversation, item by item: emails and
 *    WhatsApp messages sent from the app (with who they went to, how, the
 *    whole text, the service's message id and any error), and calls,
 *    meetings, notes and messages received, logged by hand. Each can carry
 *    a follow-up (a date, done or not). A client's conversation goes with
 *    the client (ON DELETE CASCADE). The people an item names (its author,
 *    who followed up) can't be removed from the practice while it does.
 *  - email_templates: the practice's templates with merge fields; the
 *    starting ones are seeded here and marked built-in (they can be reset
 *    to the original wording, not deleted).
 *  - documents: files copied into the data folder's documents folder, one
 *    folder per client, recorded by a path relative to that folder so a
 *    backup restored elsewhere still finds them. Records the practice must
 *    keep: no CASCADE, so a client with documents can't be deleted, and
 *    only a partner deletes one.
 *
 * Nothing existing is changed.
 */
import { DEFAULT_TEMPLATES } from '@shared/contracts/comms'
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, dateCheck } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const CHANNELS = ['email', 'whatsapp', 'call', 'meeting', 'note'] as const
const DIRECTIONS = ['outgoing', 'incoming'] as const
const STATUSES = ['logged', 'opened', 'pending', 'sent', 'failed'] as const
const SENT_VIA = ['mail_app', 'smtp', 'microsoft365', 'resend', 'whatsapp'] as const
const TEMPLATE_CHANNELS = ['email', 'whatsapp', 'both'] as const
const CATEGORIES = ['general', 'accounts', 'tax', 'vat', 'payroll', 'companies_house', 'identity', 'engagement', 'correspondence', 'bank', 'other'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

const BY = `created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`

export const migration0801Comms: Migration = {
  id: '0801_comms',
  up(db) {
    db.exec(`
CREATE TABLE communications (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN (${list(CHANNELS)})),
  direction TEXT CHECK (direction IS NULL OR direction IN (${list(DIRECTIONS)})),
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'logged' CHECK (status IN (${list(STATUSES)})),
  -- Who it went to: the addresses, or the WhatsApp number.
  recipients TEXT,
  sent_via TEXT CHECK (sent_via IS NULL OR sent_via IN (${list(SENT_VIA)})),
  message_id TEXT,
  error TEXT,
  template_key TEXT,
  -- When it happened: the call, the meeting, the sending. ISO 8601 UTC.
  happened_at TEXT NOT NULL,
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  with_whom TEXT,
  follow_up_on TEXT ${dateCheck('follow_up_on')},
  follow_up_done_at TEXT,
  follow_up_done_by INTEGER REFERENCES users(id),
  author_id INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY},
  CHECK (follow_up_done_at IS NULL OR follow_up_on IS NOT NULL)
) STRICT;
CREATE INDEX communications_client_time ON communications(client_id, happened_at);
CREATE INDEX communications_time ON communications(happened_at);
CREATE INDEX communications_follow_up ON communications(follow_up_on) WHERE follow_up_on IS NOT NULL AND follow_up_done_at IS NULL;
CREATE INDEX communications_author ON communications(author_id);

CREATE TABLE email_templates (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE CHECK (length(key) BETWEEN 1 AND 60),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  channel TEXT NOT NULL DEFAULT 'both' CHECK (channel IN (${list(TEMPLATE_CHANNELS)})),
  subject TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(trim(body)) > 0),
  built_in INTEGER NOT NULL DEFAULT 0 ${boolCheck('built_in')},
  ${TIMESTAMPS},
  ${BY}
) STRICT;

CREATE TABLE documents (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with documents can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
  -- Relative to the documents folder, with / between parts: 'CL0042/Accounts 2026.pdf'.
  rel_path TEXT NOT NULL UNIQUE CHECK (length(rel_path) > 0),
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN (${list(CATEGORIES)})),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  note TEXT,
  added_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY}
) STRICT;
CREATE INDEX documents_client ON documents(client_id, created_at);
CREATE INDEX documents_added_by ON documents(added_by);
`)
    const insert = db.prepare('INSERT INTO email_templates (key, name, channel, subject, body, built_in) VALUES (?, ?, ?, ?, ?, 1)')
    for (const t of DEFAULT_TEMPLATES) insert.run(t.key, t.name, t.channel, t.subject, t.body)
  }
}
