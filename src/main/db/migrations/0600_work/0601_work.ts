/**
 * The work domain's tables:
 *
 *  - tasks: the practice's to-do list. A task names a person, a due date, a
 *    priority and a status (done and cancelled are both closed), and may
 *    belong to a client and to one of that client's deadlines. A client's
 *    tasks go with the client (ON DELETE CASCADE); a deadline worked out
 *    again leaves its task behind (SET NULL). The people a task names can't
 *    be removed from the practice while it does.
 *  - invoices and invoice_lines: an invoice (or a credit note) is a draft
 *    until it is issued, when it gets its number; the number is never
 *    reused (a cancelled invoice keeps it). Lines carry VAT each; the
 *    totals are kept on the invoice. A record the practice must keep: it
 *    stops the client being deleted, and only a partner deletes one once
 *    issued.
 *  - receipts: money received, optionally for one invoice; below zero for
 *    a refund. Kept records too.
 *  - wip_entries: time (minutes at an hourly rate) or a fixed fee, valued
 *    in pence, billable or not, and the invoice that billed it (SET NULL
 *    when that invoice goes, so the work is unbilled again). Kept records.
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, dateCheck } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const
const TASK_PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const
const INVOICE_KINDS = ['invoice', 'credit_note'] as const
const INVOICE_STATUSES = ['draft', 'open', 'paid', 'cancelled'] as const
const VAT_RATES = ['standard', 'reduced', 'zero', 'exempt'] as const
const RECEIPT_METHODS = ['bank_transfer', 'card', 'direct_debit', 'cheque', 'cash', 'other'] as const
const WIP_KINDS = ['time', 'fee'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

const BY = `created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`

export const migration0601Work: Migration = {
  id: '0601_work',
  up(db) {
    db.exec(`
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  notes TEXT,
  assignee_id INTEGER REFERENCES users(id),
  due_date TEXT ${dateCheck('due_date')},
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN (${list(TASK_PRIORITIES)})),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN (${list(TASK_STATUSES)})),
  done_at TEXT,
  done_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY},
  CHECK ((status IN ('done', 'cancelled')) = (done_at IS NOT NULL))
) STRICT;
CREATE INDEX tasks_open_due ON tasks(due_date) WHERE status IN ('open', 'in_progress');
CREATE INDEX tasks_client ON tasks(client_id);
CREATE INDEX tasks_assignee ON tasks(assignee_id);
CREATE INDEX tasks_deadline ON tasks(deadline_id) WHERE deadline_id IS NOT NULL;
CREATE INDEX tasks_done ON tasks(done_at) WHERE done_at IS NOT NULL;

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with invoices can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL DEFAULT 'invoice' CHECK (kind IN (${list(INVOICE_KINDS)})),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (${list(INVOICE_STATUSES)})),
  -- Given when issued ('INV-0012'); the number (and its sequence) is never reused.
  number TEXT UNIQUE COLLATE NOCASE,
  prefix TEXT,
  sequence INTEGER CHECK (sequence IS NULL OR sequence >= 1),
  -- For a credit note: the invoice it is against.
  credits_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_date TEXT ${dateCheck('invoice_date')},
  due_date TEXT ${dateCheck('due_date')},
  reference TEXT,
  notes TEXT,
  net_pence INTEGER NOT NULL DEFAULT 0 CHECK (net_pence >= 0),
  vat_pence INTEGER NOT NULL DEFAULT 0 CHECK (vat_pence >= 0),
  gross_pence INTEGER NOT NULL DEFAULT 0 CHECK (gross_pence >= 0),
  paid_on TEXT ${dateCheck('paid_on')},
  cancelled_reason TEXT,
  cancelled_at TEXT,
  issued_at TEXT,
  issued_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY},
  CHECK ((status = 'draft') = (number IS NULL)),
  CHECK ((number IS NULL) = (sequence IS NULL)),
  CHECK ((number IS NULL) = (prefix IS NULL)),
  CHECK ((number IS NULL) = (issued_at IS NULL)),
  CHECK (status <> 'paid' OR paid_on IS NOT NULL),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK (status <> 'cancelled' OR (cancelled_reason IS NOT NULL AND length(trim(cancelled_reason)) > 0))
) STRICT;
CREATE INDEX invoices_client ON invoices(client_id, invoice_date);
CREATE INDEX invoices_status ON invoices(status);
CREATE INDEX invoices_open_due ON invoices(due_date) WHERE status = 'open';
CREATE INDEX invoices_credits ON invoices(credits_invoice_id) WHERE credits_invoice_id IS NOT NULL;
CREATE INDEX invoices_sequence ON invoices(kind, sequence) WHERE sequence IS NOT NULL;
CREATE INDEX invoices_issued_by ON invoices(issued_by) WHERE issued_by IS NOT NULL;

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 1),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  -- The service the work was for ('accounts', 'vat'), when it was one.
  service TEXT,
  net_pence INTEGER NOT NULL CHECK (net_pence >= 0),
  vat_rate TEXT NOT NULL DEFAULT 'standard' CHECK (vat_rate IN (${list(VAT_RATES)})),
  vat_pence INTEGER NOT NULL DEFAULT 0 CHECK (vat_pence >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (invoice_id, position)
) STRICT;

CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with receipts can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  received_on TEXT NOT NULL ${dateCheck('received_on')},
  -- Below zero for a refund.
  amount_pence INTEGER NOT NULL CHECK (amount_pence <> 0),
  method TEXT CHECK (method IS NULL OR method IN (${list(RECEIPT_METHODS)})),
  reference TEXT,
  notes TEXT,
  recorded_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY}
) STRICT;
CREATE INDEX receipts_client ON receipts(client_id, received_on);
CREATE INDEX receipts_invoice ON receipts(invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX receipts_received ON receipts(received_on);
CREATE INDEX receipts_recorded_by ON receipts(recorded_by) WHERE recorded_by IS NOT NULL;

CREATE TABLE wip_entries (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with work in progress can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  entry_date TEXT NOT NULL ${dateCheck('entry_date')},
  kind TEXT NOT NULL DEFAULT 'time' CHECK (kind IN (${list(WIP_KINDS)})),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  service TEXT,
  minutes INTEGER CHECK (minutes IS NULL OR minutes >= 0),
  -- Per hour.
  rate_pence INTEGER CHECK (rate_pence IS NULL OR rate_pence >= 0),
  value_pence INTEGER NOT NULL CHECK (value_pence >= 0),
  billable INTEGER NOT NULL DEFAULT 1 ${boolCheck('billable')},
  person_id INTEGER REFERENCES users(id),
  -- The invoice this was billed on; null while unbilled.
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  ${BY},
  CHECK (kind <> 'time' OR (minutes IS NOT NULL AND rate_pence IS NOT NULL))
) STRICT;
CREATE INDEX wip_entries_client ON wip_entries(client_id, entry_date);
CREATE INDEX wip_entries_unbilled ON wip_entries(client_id) WHERE invoice_id IS NULL AND billable = 1;
CREATE INDEX wip_entries_invoice ON wip_entries(invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX wip_entries_person ON wip_entries(person_id) WHERE person_id IS NOT NULL;
`)
  }
}
