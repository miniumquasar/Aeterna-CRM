/**
 * Enquiries and their timelines (block 11C; OD-154;
 * docs/08_Client_Files_Messages_Onboarding.md §6; docs/05_Schema.md §6.7.9
 * and §6.7.10): the intake domain's first tables.
 *
 *  - enquiries: someone who has asked about the practice's services and is not
 *    a client: who they are, what they want, where they came from, how far it
 *    has got and who owns it. It has no client code and is in no list or count
 *    of clients. It ends in one of two ways: `won`, when it is converted, and
 *    then it names the client it became; or `lost`, and then it has the day
 *    it was lost, why, and the day it is erased.
 *  - enquiry_entries: its timeline: messages attached to it, calls, meetings
 *    and notes, which become the client's communications when it is
 *    converted, and its steps (`step`, each naming the status it moved to),
 *    which stay with it.
 *
 * The CHECKs hold what a single row can hold: a name that is not blank; a
 * type among the client types, or none while it isn't known; the reason, the
 * two dates and nothing less exactly while an enquiry is lost, with the
 * second no earlier than the first; a client and a time exactly while it is
 * won; a direction on a message and on nothing that has none; a status on a
 * step and on nothing else; a length on a call or a meeting only. What needs
 * other rows (which steps are allowed, who may own one, that a lost one's day
 * follows the period in force) is the intake domain's code.
 *
 * Keys: `client_id` is CASCADE, so a client deleted as a mistake takes the
 * enquiry it came from with it, and `enquiry_id` is CASCADE, so an erased
 * enquiry leaves no entry. `folder_id` is SET NULL: a folder's record is the
 * files domain's (`file_folders`, whose kind `enquiry` has waited for this
 * since 1301), and one folder is one enquiry's. `owner_id` and `author_id`
 * take NO ACTION, so a person with enquiries is kept until they are given to
 * someone else (05_Schema.md §4.3 rule 10; the domain says so in words). The
 * other keys to `users` are SET NULL. Every key has an index led by it. Each
 * table makes its own pair of instant triggers (OD-9). Nothing existing is
 * changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const TYPES = ['company', 'llp', 'partnership', 'sole_trader', 'individual', 'trust', 'charity'] as const
const SOURCES = ['email', 'whatsapp', 'phone', 'referral', 'website', 'in_person', 'other'] as const
const STATUSES = ['new', 'contacted', 'proposal_sent', 'won', 'lost'] as const
const LOST_REASONS = ['chose_another', 'price', 'no_reply', 'not_a_fit', 'other'] as const
const ENTRY_KINDS = ['email', 'whatsapp', 'call', 'meeting', 'note', 'step'] as const
const DIRECTIONS = ['outgoing', 'incoming'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const ENQUIRIES_INSTANTS = ['won_at', 'created_at', 'updated_at'] as const
export const ENQUIRY_ENTRIES_INSTANTS = ['happened_at', 'created_at', 'updated_at'] as const

export const migration1401Enquiries: Migration = {
  id: '1401_enquiries',
  up(db) {
    db.exec(`
CREATE TABLE enquiries (
  id INTEGER PRIMARY KEY,
  -- The person or the business.
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- What they would be as a client; NULL while it isn't known, and asked for on converting.
  type TEXT CHECK (type IS NULL OR type IN (${list(TYPES)})),
  -- Who to speak to, when the name is a business's.
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  company_number TEXT,
  source TEXT NOT NULL DEFAULT 'other' CHECK (source IN (${list(SOURCES)})),
  -- Who referred them, for one.
  source_detail TEXT,
  -- What they asked for, in words.
  wants TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN (${list(STATUSES)})),
  lost_reason TEXT CHECK (lost_reason IS NULL OR lost_reason IN (${list(LOST_REASONS)})),
  lost_note TEXT,
  lost_on TEXT ${dateCheck('lost_on')},
  -- The day a lost enquiry is erased: lost_on and the period in force.
  erase_on TEXT ${dateCheck('erase_on')},
  -- Whose it is; NULL while it is nobody's. No CASCADE: a person who owns enquiries is kept.
  owner_id INTEGER REFERENCES users(id) ON DELETE NO ACTION,
  -- Its folder's record; NULL while no place is chosen for client folders. Once converted the folder is the client's.
  folder_id INTEGER REFERENCES file_folders(id) ON DELETE SET NULL,
  -- The client it became.
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  won_at TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((status = 'lost') = (lost_reason IS NOT NULL)),
  CHECK ((status = 'lost') = (lost_on IS NOT NULL)),
  CHECK ((status = 'lost') = (erase_on IS NOT NULL)),
  CHECK (lost_note IS NULL OR status = 'lost'),
  CHECK (erase_on IS NULL OR erase_on >= lost_on),
  CHECK ((status = 'won') = (client_id IS NOT NULL)),
  CHECK ((status = 'won') = (won_at IS NOT NULL))
) STRICT;
CREATE INDEX enquiries_open ON enquiries(status, updated_at);
CREATE INDEX enquiries_owner ON enquiries(owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX enquiries_erase ON enquiries(erase_on) WHERE erase_on IS NOT NULL;
CREATE UNIQUE INDEX enquiries_folder ON enquiries(folder_id) WHERE folder_id IS NOT NULL;
CREATE UNIQUE INDEX enquiries_client ON enquiries(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX enquiries_created_by ON enquiries(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX enquiries_updated_by ON enquiries(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('enquiries', ENQUIRIES_INSTANTS)}
CREATE TABLE enquiry_entries (
  id INTEGER PRIMARY KEY,
  -- An erased enquiry leaves no entry.
  enquiry_id INTEGER NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (${list(ENTRY_KINDS)})),
  direction TEXT CHECK (direction IS NULL OR direction IN (${list(DIRECTIONS)})),
  subject TEXT,
  body TEXT NOT NULL DEFAULT '',
  -- For a step: the status it moved to.
  moved_to TEXT CHECK (moved_to IS NULL OR moved_to IN (${list(STATUSES)})),
  -- When it happened: the call, the meeting, the message. ISO 8601 UTC.
  happened_at TEXT NOT NULL,
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  -- Who logged it; NULL for a message received. No CASCADE: a person who wrote on a timeline is kept.
  author_id INTEGER REFERENCES users(id) ON DELETE NO ACTION,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((kind IN ('email', 'whatsapp', 'call')) = (direction IS NOT NULL)),
  CHECK ((kind = 'step') = (moved_to IS NOT NULL)),
  CHECK (duration_minutes IS NULL OR kind IN ('call', 'meeting'))
) STRICT;
CREATE INDEX enquiry_entries_time ON enquiry_entries(enquiry_id, happened_at);
CREATE INDEX enquiry_entries_author ON enquiry_entries(author_id) WHERE author_id IS NOT NULL;
CREATE INDEX enquiry_entries_created_by ON enquiry_entries(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX enquiry_entries_updated_by ON enquiry_entries(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('enquiry_entries', ENQUIRY_ENTRIES_INSTANTS)}`)
  }
}
