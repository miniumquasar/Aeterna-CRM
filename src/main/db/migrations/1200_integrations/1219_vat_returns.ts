/**
 * The VAT returns filed through the CRM (07 §27.2 row 1219, §28 "a
 * submission's outcome is unknown", §30.3 the VAT return dialog, OD-51, C9.6):
 *
 *  - vat_returns: one row per attempt to file a return for a `vat_obligations`
 *    row, in one environment. It keeps the nine boxes in whole pence, the
 *    SHA-256 of the payload sent, the version of the declaration text the
 *    person ticked, who confirmed it and when, the client's approval of the
 *    figures (the date, how they approved, and an optional document; OD-51,
 *    required before the declaration because it says the client approved the
 *    information), the state, and HMRC's receipt: the processing date (an
 *    instant, `processed_at`), the form bundle number, the payment indicator
 *    and the charge reference.
 *
 * The row is committed with `state = 'sending'` before the POST (§28). A 201
 * sets `accepted` and the receipt; HMRC's refusal sets `refused` with its
 * code; a timeout, a 5xx or a crash leaves the outcome `unknown` (a `sending`
 * row found at start-up becomes `unknown`). Nothing is ever re-posted
 * automatically, and while a row for the obligation is `sending` or `unknown`
 * the dialog refuses a new submission. The receipt is filled only on an
 * accepted row, and may stay empty on one: a `DUPLICATE_SUBMISSION` read as
 * already filed has no form bundle number or charge reference ("not returned
 * by HMRC"). An obligation has at most one accepted return. The receipt's
 * values are stored as HMRC gives them; the period key is never copied here
 * (it stays on `vat_obligations`, §27.3).
 *
 * The boxes hold what the CRM sent, so the arithmetic of §30.3 holds on every
 * row: box 3 = box 1 + box 2, box 5 = |box 3 − box 4|, and boxes 6 to 9 are
 * whole pounds. HMRC's ranges are the pure rules' (P8.37), not the schema's.
 *
 * A receipt is kept like `hmrc_submission_log` (0501_compliance): the client
 * reference has no CASCADE, so a client with a return cannot be deleted, and
 * neither can its obligation row. Who confirmed it has no ON DELETE action
 * either, as `hmrc_submission_log.submitted_by`. The link to the deadline the
 * return files is `ON DELETE SET NULL` (§27.2: `applyFacts` hard-deletes
 * deadlines), and so is the approval document (the date and method stay).
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const STATES = ['sending', 'accepted', 'refused', 'unknown'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** A CHECK that `column` is null or text that is not blank. */
const textCheck = (column: string): string => `CHECK (${column} IS NULL OR length(trim(${column})) > 0)`

export const migration1219VatReturns: Migration = {
  id: '1219_vat_returns',
  up(db) {
    db.exec(`
CREATE TABLE vat_returns (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- No CASCADE: a client with a return can't be deleted (as hmrc_submission_log).
  client_id INTEGER NOT NULL REFERENCES clients(id),
  -- The obligation the return is for; no CASCADE either. Its period key is never copied here.
  obligation_id INTEGER NOT NULL REFERENCES vat_obligations(id),
  -- The deadline the return files, when matched; a deadline deleted clears it.
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL,
  -- The nine boxes as sent, in whole pence.
  box1_pence INTEGER NOT NULL,
  box2_pence INTEGER NOT NULL,
  box3_pence INTEGER NOT NULL,
  box4_pence INTEGER NOT NULL,
  box5_pence INTEGER NOT NULL,
  box6_pence INTEGER NOT NULL,
  box7_pence INTEGER NOT NULL,
  box8_pence INTEGER NOT NULL,
  box9_pence INTEGER NOT NULL,
  -- The SHA-256 of the payload sent, lower-case hex.
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'),
  -- The version of the agent declaration text (§25.4) the person ticked.
  declaration_version TEXT NOT NULL CHECK (length(trim(declaration_version)) > 0),
  -- Who confirmed it, with password re-entry, and when (an instant, ISO 8601 UTC).
  confirmed_by INTEGER NOT NULL REFERENCES users(id),
  confirmed_at TEXT NOT NULL,
  -- The client's approval of the figures (OD-51): the civil date, how they approved, and an optional document.
  client_approved_on TEXT NOT NULL ${dateCheck('client_approved_on')},
  client_approval_method TEXT NOT NULL CHECK (length(trim(client_approval_method)) > 0),
  client_approval_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  -- Written 'sending' before the POST (§28).
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN (${list(STATES)})),
  -- HMRC's receipt, as given; only on an accepted row, and possibly empty there (DUPLICATE_SUBMISSION).
  -- processed_at is HMRC's processingDate, an instant as given.
  processed_at TEXT ${textCheck('processed_at')},
  form_bundle_number TEXT ${textCheck('form_bundle_number')},
  payment_indicator TEXT ${textCheck('payment_indicator')},
  charge_ref_number TEXT ${textCheck('charge_ref_number')},
  -- HMRC's error code; only on a refused row.
  refusal_code TEXT ${textCheck('refusal_code')},
  ${TIMESTAMPS},
  CHECK (box3_pence = box1_pence + box2_pence),
  CHECK (box5_pence = abs(box3_pence - box4_pence)),
  CHECK (box6_pence % 100 = 0 AND box7_pence % 100 = 0 AND box8_pence % 100 = 0 AND box9_pence % 100 = 0),
  CHECK (state = 'accepted' OR (processed_at IS NULL AND form_bundle_number IS NULL AND payment_indicator IS NULL AND charge_ref_number IS NULL)),
  CHECK (state = 'refused' OR refusal_code IS NULL),
  CHECK (updated_at >= created_at)
) STRICT;
-- The client's returns, for the HMRC tab; also the index a client delete walks (to refuse it).
CREATE INDEX vat_returns_client ON vat_returns(client_id, environment, confirmed_at);
-- An obligation's returns, for the dialog's check for one 'sending' or 'unknown'; also walked if an obligation were deleted.
CREATE INDEX vat_returns_obligation ON vat_returns(obligation_id, state);
-- At most one accepted return per obligation.
CREATE UNIQUE INDEX vat_returns_one_accepted ON vat_returns(obligation_id) WHERE state = 'accepted';
-- The returns whose outcome is not settled, for the start-up sweep and the checks.
CREATE INDEX vat_returns_unsettled ON vat_returns(environment, state) WHERE state IN ('sending', 'unknown');
-- A deadline, a person or a document deleted finds its returns without scanning the table.
CREATE INDEX vat_returns_deadline ON vat_returns(deadline_id) WHERE deadline_id IS NOT NULL;
CREATE INDEX vat_returns_confirmed_by ON vat_returns(confirmed_by);
CREATE INDEX vat_returns_approval_document ON vat_returns(client_approval_document_id) WHERE client_approval_document_id IS NOT NULL;
`)
  }
}
