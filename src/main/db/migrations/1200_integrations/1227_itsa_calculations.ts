/**
 * The Making Tax Digital for Income Tax calculations HMRC holds for each
 * client (07 §27.2 row 1227, §25.1 Individual Calculations 8.0, R2, read and
 * in-year, main agent only; C11.4):
 *
 *  - itsa_calculations: one row per calculation HMRC has listed for a client,
 *    in one environment: HMRC's calculation id, its type (an in-year
 *    estimate, an intent to finalise or amend, a final declaration or a
 *    confirmed amendment; stored as snake_case keys of HMRC's names), the tax
 *    year ('2026-27'), who HMRC says asked for it (`requestedBy`: the
 *    customer, HMRC or an agent) and, when it was triggered from the CRM, the
 *    person who did (null otherwise, and when that person is removed), when
 *    HMRC calculated it (an instant, as given), its outcome (processed or
 *    error), and the summary the CRM last retrieved for the calculation
 *    viewer (a JSON object, whole pence; null until retrieved, with the time
 *    it was retrieved).
 *
 * Main agent only: Individual Calculations is never called for a client whose
 * agent type is supporting (07 §27.3, `hmrc_relationships.agent_type`), so
 * the sync writes rows only for main agents; the gate is in the sync (P8.81),
 * since a key to the relationship would not survive its replacement. 9.0
 * (HMRC's corrections, the tax return and amendments) is not used, so nothing
 * here files anything. The summary never holds a NINO, a token or HMRC's
 * whole response body.
 *
 * HMRC's calculation id is unique, so a calculation is one row per
 * environment; the sync refreshes it when listed again. A client deleted
 * takes its rows with it (§26.6: HMRC data is deleted with the client). The
 * table never references `deadlines`. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
// HMRC's calculationType in 8.0: in-year, intent-to-finalise, intent-to-amend, final-declaration, confirm-amendment.
const TYPES = ['in_year', 'intent_to_finalise', 'intent_to_amend', 'final_declaration', 'confirm_amendment'] as const
// HMRC's requestedBy.
const REQUESTERS = ['customer', 'hmrc', 'agent'] as const
// HMRC's calculationOutcome, PROCESSED or ERROR.
const OUTCOMES = ['processed', 'error'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

const HEX4 = '[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'
// HMRC's calculationId: a UUID ('f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c'), or 8 digits for an older calculation.
const CALCULATION_ID = `${HEX4}${HEX4}-${HEX4}-${HEX4}-${HEX4}-${HEX4}${HEX4}${HEX4}`
const INSTANT = (column: string): string => `${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'`

export const migration1227ItsaCalculations: Migration = {
  id: '1227_itsa_calculations',
  up(db) {
    db.exec(`
CREATE TABLE itsa_calculations (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's calculationId.
  calculation_id TEXT NOT NULL CHECK (calculation_id GLOB '${CALCULATION_ID}' OR calculation_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  calculation_type TEXT NOT NULL CHECK (calculation_type IN (${list(TYPES)})),
  -- The tax year, '2026-27': the second year is the first plus one.
  tax_year TEXT NOT NULL CHECK (
    tax_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND CAST(substr(tax_year, 6, 2) AS INTEGER) = (CAST(substr(tax_year, 1, 4) AS INTEGER) + 1) % 100
  ),
  -- Who HMRC says asked for it.
  requested_by TEXT NOT NULL CHECK (requested_by IN (${list(REQUESTERS)})),
  -- The person who triggered it from the CRM; null when it was not triggered here, or that person was removed.
  triggered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- HMRC's calculationTimestamp: when HMRC calculated it (an instant, ISO 8601, as given).
  calculated_at TEXT NOT NULL CHECK (${INSTANT('calculated_at')}),
  -- HMRC's calculationOutcome; null until HMRC gives one.
  outcome TEXT CHECK (outcome IS NULL OR outcome IN (${list(OUTCOMES)})),
  -- The summary last retrieved for the calculation viewer (a JSON object, amounts in whole pence); null until retrieved.
  summary TEXT CHECK (summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')),
  -- When the summary was retrieved (an instant, ISO 8601 UTC); set exactly when the summary is.
  retrieved_at TEXT CHECK (retrieved_at IS NULL OR ${INSTANT('retrieved_at')}),
  -- When the CRM first and last saw HMRC list it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((summary IS NULL) = (retrieved_at IS NULL)),
  -- A calculation triggered from the CRM is an agent's request.
  CHECK (triggered_by IS NULL OR requested_by = 'agent'),
  CHECK (last_seen_at >= first_seen_at)
) STRICT;
-- HMRC's calculation id is unique: one row per environment.
CREATE UNIQUE INDEX itsa_calculations_calculation ON itsa_calculations(environment, calculation_id);
-- The client's calculations by year, latest first for the viewer; also walked when a client is deleted.
CREATE INDEX itsa_calculations_client ON itsa_calculations(client_id, environment, tax_year, calculated_at);
-- The calculations a person triggered; walked when a person is removed.
CREATE INDEX itsa_calculations_triggered_by ON itsa_calculations(triggered_by) WHERE triggered_by IS NOT NULL;
`)
  }
}
