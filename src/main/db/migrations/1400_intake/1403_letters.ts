/**
 * Proposals and letters (block 11H, 08 §10; OD-158): each one the app writes,
 * whom it is for, how far it has got, and its lines of services and fees. The
 * practice's own wording and fee table are settings
 * (src/main/intake/letters/settings.ts); a letter keeps the text it was made
 * with. Described in docs/05_Schema.md §6.7.24 and §6.7.25.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, dateCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const KINDS = ['proposal', 'engagement', 'clearance'] as const
const STATES = ['draft', 'ready', 'sent', 'accepted', 'declined', 'withdrawn'] as const
const FREQUENCIES = ['one_off', 'weekly', 'monthly', 'quarterly', 'annual'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Its instants, for its pair of triggers. */
export const LETTERS_INSTANTS = ['made_at', 'created_at', 'updated_at'] as const

export const migration1403Letters: Migration = {
  id: '1403_letters',
  up(db) {
    db.exec(`
CREATE TABLE letters (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN (${list(KINDS)})),
  -- Whom it is for, or for a clearance letter, about. An enquiry's becomes the client's when it is converted.
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  enquiry_id INTEGER REFERENCES enquiries(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  -- With its merge fields while it is a draft, and filled in once it is made.
  body TEXT NOT NULL,
  -- Whether the fees are said to be before VAT.
  plus_vat INTEGER NOT NULL DEFAULT 0 ${boolCheck('plus_vat')},
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN (${list(STATES)})),
  -- The day a proposal stays open until.
  valid_until TEXT ${dateCheck('valid_until')},
  -- The previous accountant, for a clearance letter.
  to_name TEXT,
  to_email TEXT,
  to_address TEXT,
  -- When it was made into a PDF, and the file.
  made_at TEXT,
  client_file_id INTEGER REFERENCES client_files(id) ON DELETE SET NULL,
  file_name TEXT,
  sent_on TEXT ${dateCheck('sent_on')},
  -- The Message-ID of the email it went to an enquiry with, so that its copy in the Sent folder is known. A client's is on their conversation.
  message_id TEXT,
  -- The day it was accepted, signed, answered, declined or withdrawn.
  closed_on TEXT ${dateCheck('closed_on')},
  -- The signed copy, or the answer, and where it is when it isn't a file here.
  answer_file_id INTEGER REFERENCES client_files(id) ON DELETE SET NULL,
  answer_file_name TEXT,
  answer_note TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((client_id IS NULL) <> (enquiry_id IS NULL)),
  CHECK (kind = 'proposal' OR client_id IS NOT NULL),
  CHECK (state <> 'declined' OR kind = 'proposal'),
  CHECK ((state = 'draft') = (made_at IS NULL)),
  CHECK (sent_on IS NULL OR (state <> 'draft' AND state <> 'ready')),
  CHECK (sent_on IS NOT NULL OR state IN ('draft', 'ready', 'withdrawn')),
  CHECK ((closed_on IS NOT NULL) = (state IN ('accepted', 'declined', 'withdrawn')))
) STRICT;
CREATE INDEX letters_client ON letters(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX letters_enquiry ON letters(enquiry_id) WHERE enquiry_id IS NOT NULL;
CREATE INDEX letters_open ON letters(state) WHERE state IN ('draft', 'ready', 'sent');
CREATE INDEX letters_client_file ON letters(client_file_id) WHERE client_file_id IS NOT NULL;
CREATE INDEX letters_answer_file ON letters(answer_file_id) WHERE answer_file_id IS NOT NULL;
CREATE INDEX letters_message ON letters(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX letters_created_by ON letters(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX letters_updated_by ON letters(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('letters', LETTERS_INSTANTS)}
CREATE TABLE letter_lines (
  id INTEGER PRIMARY KEY,
  letter_id INTEGER NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  -- One of the practice's services, as on a client's record.
  service TEXT NOT NULL CHECK (length(service) > 0),
  label TEXT NOT NULL CHECK (length(trim(label)) > 0),
  -- What is included.
  about TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL CHECK (frequency IN (${list(FREQUENCIES)})),
  -- NULL for a fee still to be agreed.
  fee_pence INTEGER CHECK (fee_pence IS NULL OR fee_pence >= 0)
) STRICT;
CREATE UNIQUE INDEX letter_lines_order ON letter_lines(letter_id, position);`)
  }
}
