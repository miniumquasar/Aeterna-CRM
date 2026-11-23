/**
 * Accounting periods (OD-46 part 5; C15.25; docs/07_Onboarding_Corrections.md
 * §36.7, "the model"): the compliance table `accounting_periods`, one row per
 * period of account (scope `accounts`) or Corporation Tax period only (scope
 * `ct`) that a person, Companies House or a stop fixed for a client. The
 * deadline generator keeps a recorded period exactly and works out the rest
 * from the client's year end, which stays as the pattern after the last fixed
 * period (P7.46).
 *
 * Each row holds the client, the scope, the period (starts on, ends on, both
 * inclusive), the change (`shortened`, `extended`, `one_off`, `first`,
 * `final`, `correction`), the accounting reference date when the period was
 * made up to a date within 7 days of it (CA 2006 s390(3)), the AA01 notice
 * date, a required reason, the evidence, the origin (`person`,
 * `companies_house`, `stop`), a limit exception (`over_18_months`,
 * `align_group`, `administration`, `secretary_of_state`) with its reason,
 * timestamps and who.
 *
 * The CHECKs hold what a single row can hold: real dates; the end after the
 * start; a reference date at most 7 days from the end; a person's shortened or
 * extended change has its AA01 date; an exception has its reason, and a reason
 * only comes with an exception. What needs other rows or the law's judgement
 * (an overlap within a scope, the 18-month limit, the 5-year rule, a notice
 * after the filing deadline, filed rows touched) is checkAccountingPeriod()'s
 * (src/shared/domain/accounting-periods.ts, P7.46), used by the dialog and the
 * handler. UNIQUE (client_id, scope, starts_on) stops the plainest duplicate.
 *
 * It is 0505 because 0504 went to the instant-shape triggers (P1.41c); as that
 * migration runs before this one, this table makes its own pair of instant
 * triggers (instantTriggers(), OD-9). The two `*_by` keys to `users` have
 * partial indexes, so removing a person never scans the table. Nothing
 * existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const SCOPES = ['accounts', 'ct'] as const
const CHANGES = ['shortened', 'extended', 'one_off', 'first', 'final', 'correction'] as const
const ORIGINS = ['person', 'companies_house', 'stop'] as const
const LIMIT_EXCEPTIONS = ['over_18_months', 'align_group', 'administration', 'secretary_of_state'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
const filled = (column: string): string => `${column} IS NOT NULL AND length(trim(${column})) > 0`

/** The table's instants, for its own pair of triggers. */
export const ACCOUNTING_PERIODS_INSTANTS = ['created_at', 'updated_at'] as const

export const migration0505AccountingPeriods: Migration = {
  id: '0505_accounting_periods',
  up(db) {
    db.exec(`
CREATE TABLE accounting_periods (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- A period of account, or a Corporation Tax period only.
  scope TEXT NOT NULL CHECK (scope IN (${list(SCOPES)})),
  -- The period, both days included.
  starts_on TEXT NOT NULL ${dateCheck('starts_on')},
  ends_on TEXT NOT NULL ${dateCheck('ends_on')},
  change TEXT NOT NULL CHECK (change IN (${list(CHANGES)})),
  -- The accounting reference date, when the period was made up to a date within 7 days of it (CA 2006 s390(3)).
  reference_date TEXT ${dateCheck('reference_date')},
  -- The day the AA01 notice was given to Companies House.
  notice_on TEXT ${dateCheck('notice_on')},
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  evidence TEXT,
  origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN (${list(ORIGINS)})),
  -- A partner's exception to a limit of CA 2006 s392, with why.
  limit_exception TEXT CHECK (limit_exception IS NULL OR limit_exception IN (${list(LIMIT_EXCEPTIONS)})),
  limit_exception_reason TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (client_id, scope, starts_on),
  CHECK (ends_on > starts_on),
  CHECK (reference_date IS NULL OR abs(julianday(reference_date) - julianday(ends_on)) <= 7),
  -- A person's shortened or extended change has its AA01 date: written as the other changes, so the list stays a subset of change's.
  CHECK (origin <> 'person' OR notice_on IS NOT NULL OR change IN ('one_off', 'first', 'final', 'correction')),
  CHECK (limit_exception IS NULL OR (${filled('limit_exception_reason')})),
  CHECK (limit_exception IS NOT NULL OR limit_exception_reason IS NULL)
) STRICT;
CREATE INDEX accounting_periods_client ON accounting_periods(client_id, scope, ends_on);
CREATE INDEX accounting_periods_created_by ON accounting_periods(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX accounting_periods_updated_by ON accounting_periods(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('accounting_periods', ACCOUNTING_PERIODS_INSTANTS)}`)
  }
}
