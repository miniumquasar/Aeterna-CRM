/**
 * The HMRC payment journeys started from the CRM (07 §27.2 row 1220, §25.1
 * Initiate payment, OD-38, C9.16):
 *
 *  - hmrc_payment_journeys: one row per *Pay now* ("Open HMRC's payment page
 *    (you will be paying)") on a VAT liability or a Self Assessment balance,
 *    in one environment. It keeps HMRC's tax regime (`Vat`,
 *    `SelfAssessment`, as HMRC spells them), the kind of reference the
 *    payment was placed against (`vrn` for VAT, `utr` for Self Assessment),
 *    the amount asked for in whole pence (0 lets the payer enter it on HMRC's
 *    page), HMRC's journey id, HMRC's status (`InProgress`, `Completed`,
 *    `Failed`), who started it and when, and when the status was last read
 *    from HMRC. `started_at` stands in for `created_at`; `updated_at` is when
 *    a status was last recorded.
 *
 * **No card or bank data is ever held**, and no money is handled: the payer
 * enters their details on HMRC's own page, in their browser. There is no
 * column for a card, a bank account, a sort code or the page's address. The
 * reference itself (the VRN or UTR) is not copied here either: it is the
 * client's, kept on the client record.
 *
 * The row is written once HMRC has answered the start with a journey id (a
 * start with no readable answer is `outcome-unknown`, nothing has been paid,
 * and nothing is recorded); the Pay now flow (C9.17) polls the status until
 * HMRC's ledger catches up and records each change. A journey id is unique
 * in its environment. A client deleted takes its journeys with it (§26.6:
 * HMRC data is deleted with the client). Who started it has no ON DELETE
 * action, as `vat_returns.confirmed_by`. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const REGIMES = ['Vat', 'SelfAssessment'] as const
const REFERENCE_KINDS = ['vrn', 'utr'] as const
const STATUSES = ['InProgress', 'Completed', 'Failed'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1220HmrcPaymentJourneys: Migration = {
  id: '1220_hmrc_payment_journeys',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_payment_journeys (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's tax regime, as HMRC spells it.
  regime TEXT NOT NULL CHECK (regime IN (${list(REGIMES)})),
  -- The kind of reference the payment is placed against: the 9-digit VRN for VAT, the 10-digit UTR for Self Assessment.
  reference_kind TEXT NOT NULL CHECK (reference_kind IN (${list(REFERENCE_KINDS)})),
  -- The amount asked for, in whole pence; 0 lets the payer enter it on HMRC's page.
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0),
  -- HMRC's clientJourneyId, a version 4 UUID, stored in lower case.
  journey_id TEXT NOT NULL CHECK (length(journey_id) = 36 AND journey_id GLOB '[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  -- HMRC's status, as HMRC spells it; a journey starts in progress.
  status TEXT NOT NULL DEFAULT 'InProgress' CHECK (status IN (${list(STATUSES)})),
  -- Who pressed Pay now, and when (an instant, ISO 8601 UTC).
  started_by INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL DEFAULT ${NOW},
  -- When the status was last read from HMRC; null until the first poll.
  status_checked_at TEXT,
  -- When the row last changed (a status recorded); the code sets it.
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((regime = 'Vat' AND reference_kind = 'vrn') OR (regime = 'SelfAssessment' AND reference_kind = 'utr')),
  CHECK (status_checked_at IS NULL OR status_checked_at >= started_at),
  CHECK (updated_at >= started_at)
) STRICT;
-- The client's journeys, newest last, for the HMRC tab; also walked when a client is deleted.
CREATE INDEX hmrc_payment_journeys_client ON hmrc_payment_journeys(client_id, environment, started_at);
-- A journey id is HMRC's, and unique in its environment.
CREATE UNIQUE INDEX hmrc_payment_journeys_journey ON hmrc_payment_journeys(environment, journey_id);
-- The journeys still in progress, for the status poll.
CREATE INDEX hmrc_payment_journeys_in_progress ON hmrc_payment_journeys(environment, status_checked_at) WHERE status = 'InProgress';
-- A person deleted finds their journeys without scanning the table.
CREATE INDEX hmrc_payment_journeys_started_by ON hmrc_payment_journeys(started_by);
`)
  }
}
