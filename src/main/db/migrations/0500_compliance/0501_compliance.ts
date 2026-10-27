/**
 * The compliance domain's tables:
 *
 *  - deadlines: every statutory deadline worked out for a client (or added
 *    by hand or by an import later), with the period it is for, its due
 *    date, the sentence that explains it, who looks after it and how it
 *    was closed (filed or paid, or not needed with a reason). A client's
 *    deadlines go with the client (ON DELETE CASCADE); the person a
 *    deadline names can't be removed from the practice while it does.
 *  - hmrc_submission_log: the HMRC submissions log, a record the practice must
 *    keep: it stops a client being deleted, and only a partner deletes one.
 *  - onboarding_marks: what a person marked by hand on a client's
 *    onboarding gaps (provided, or waived with a reason). The gaps
 *    themselves are worked out from the client's record each time.
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const DEADLINE_KINDS = [
  'accounts',
  'ct600',
  'ct_payment',
  'confirmation_statement',
  'vat_return',
  'self_assessment',
  'partnership_return',
  'trust_return',
  'payroll_year_end',
  'p11d',
  'cis_return',
  'mtd_update',
  'pension_redeclaration',
  'other'
] as const
const HMRC_SUBMISSION_KINDS = ['ct600', 'vat_return', 'self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d', 'cis_return', 'mtd_update', 'other'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

const TAX_YEAR = (column: string): string => `CHECK (${column} IS NULL OR (${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'))`

const BY = `created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`

export const migration0501Compliance: Migration = {
  id: '0501_compliance',
  up(db) {
    db.exec(`
CREATE TABLE deadlines (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (${list(DEADLINE_KINDS)})),
  -- The period it is for: a year end, quarter end, the tax year's end, a confirmation or re-enrolment date.
  period_end TEXT NOT NULL ${dateCheck('period_end')},
  period_start TEXT ${dateCheck('period_start')},
  tax_year TEXT ${TAX_YEAR('tax_year')},
  -- The register row it comes from ('pension:3', 'payroll:2'), or ''.
  source TEXT NOT NULL DEFAULT '',
  -- For an 'other' deadline: what it is.
  title TEXT,
  due_date TEXT NOT NULL ${dateCheck('due_date')},
  -- Why it is due then, in a sentence, and the rule (with its version) that made it.
  basis TEXT NOT NULL CHECK (length(trim(basis)) > 0),
  rule TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'generated' CHECK (origin IN ('generated', 'manual', 'imported')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filed', 'not_needed')),
  assignee_id INTEGER REFERENCES users(id),
  -- Filed (or paid) on, with the filing's reference.
  done_on TEXT ${dateCheck('done_on')},
  reference TEXT,
  not_needed_reason TEXT,
  done_by INTEGER REFERENCES users(id),
  done_at TEXT,
  note TEXT,
  ${TIMESTAMPS},
  ${BY},
  UNIQUE (client_id, kind, period_end, source),
  CHECK (status <> 'filed' OR done_on IS NOT NULL),
  CHECK (status <> 'not_needed' OR (not_needed_reason IS NOT NULL AND length(trim(not_needed_reason)) > 0)),
  CHECK ((status = 'open') = (done_at IS NULL))
) STRICT;
CREATE INDEX deadlines_open_due ON deadlines(due_date) WHERE status = 'open';
CREATE INDEX deadlines_client ON deadlines(client_id, due_date);
CREATE INDEX deadlines_assignee ON deadlines(assignee_id);
CREATE INDEX deadlines_done_by ON deadlines(done_by) WHERE done_by IS NOT NULL;

CREATE TABLE hmrc_submission_log (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with submissions logged can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL CHECK (kind IN (${list(HMRC_SUBMISSION_KINDS)})),
  period_end TEXT ${dateCheck('period_end')},
  tax_year TEXT ${TAX_YEAR('tax_year')},
  submitted_on TEXT NOT NULL ${dateCheck('submitted_on')},
  reference TEXT,
  outcome TEXT NOT NULL DEFAULT 'accepted' CHECK (outcome IN ('accepted', 'pending', 'rejected')),
  -- Tax due on the return (below zero for a repayment).
  amount_pence INTEGER,
  notes TEXT,
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL,
  submitted_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  ${BY}
) STRICT;
CREATE INDEX hmrc_submission_log_client ON hmrc_submission_log(client_id, submitted_on);
CREATE INDEX hmrc_submission_log_submitted ON hmrc_submission_log(submitted_on);
CREATE INDEX hmrc_submission_log_by ON hmrc_submission_log(submitted_by);
CREATE UNIQUE INDEX hmrc_submission_log_one_per_deadline ON hmrc_submission_log(deadline_id) WHERE deadline_id IS NOT NULL;

CREATE TABLE onboarding_marks (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  requirement TEXT NOT NULL CHECK (length(requirement) > 0),
  status TEXT NOT NULL CHECK (status IN ('provided', 'waived')),
  reason TEXT,
  marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  UNIQUE (client_id, requirement),
  CHECK (status <> 'waived' OR (reason IS NOT NULL AND length(trim(reason)) > 0))
) STRICT;
`)
  }
}
