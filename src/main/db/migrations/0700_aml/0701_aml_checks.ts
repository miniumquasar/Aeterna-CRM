/**
 * The aml domain's table:
 *
 *  - aml_checks: every customer due diligence check, periodic review and
 *    triggered review made on a client: the risk level and why, enhanced
 *    due diligence for high risk (what was done, source of funds and
 *    wealth), the ID evidence (type, the number sealed, expiry, how it was
 *    verified, the electronic check's reference), PEP and sanctions
 *    screening, the outcome and the review date. Each check is kept; the
 *    newest one gives the client's standing. A record the practice must
 *    keep: no CASCADE, so a client with checks can't be deleted, and the
 *    person who checked can't be removed while it names them. Only a
 *    partner deletes a check, and only once the retention period has
 *    passed (src/main/records/aml/checks.ts).
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck, dateCheck, encryptedCheck } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const KINDS = ['cdd', 'review', 'event'] as const
const RISKS = ['low', 'medium', 'high'] as const
const ID_TYPES = ['passport', 'driving_licence', 'national_id', 'biometric_residence_permit', 'birth_certificate', 'company_documents', 'electronic', 'other'] as const
const METHODS = ['in_person', 'certified_copy', 'electronic', 'video_call', 'other'] as const
const PEP = ['not_checked', 'clear', 'pep', 'associate'] as const
const SANCTIONS = ['not_checked', 'clear', 'potential_match', 'match'] as const
const OUTCOMES = ['verified', 'conditions', 'pending', 'not_verified'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration0701AmlChecks: Migration = {
  id: '0701_aml_checks',
  up(db) {
    db.exec(`
CREATE TABLE aml_checks (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client with AML checks can't be deleted.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL DEFAULT 'cdd' CHECK (kind IN (${list(KINDS)})),
  checked_on TEXT NOT NULL ${dateCheck('checked_on')},
  risk_level TEXT NOT NULL CHECK (risk_level IN (${list(RISKS)})),
  risk_reasons TEXT,
  -- Enhanced due diligence: required before a high-risk check can be saved, with what was done.
  edd_done INTEGER NOT NULL DEFAULT 0 ${boolCheck('edd_done')},
  edd_notes TEXT,
  source_of_funds TEXT,
  source_of_wealth TEXT,
  -- The ID evidence: its number is sealed (field-crypto, context 'aml_checks.id_number').
  id_type TEXT CHECK (id_type IS NULL OR id_type IN (${list(ID_TYPES)})),
  id_number_enc TEXT ${encryptedCheck('id_number_enc')},
  id_expires_on TEXT ${dateCheck('id_expires_on')},
  verification_method TEXT CHECK (verification_method IS NULL OR verification_method IN (${list(METHODS)})),
  electronic_check_ref TEXT,
  pep_outcome TEXT NOT NULL DEFAULT 'not_checked' CHECK (pep_outcome IN (${list(PEP)})),
  sanctions_outcome TEXT NOT NULL DEFAULT 'not_checked' CHECK (sanctions_outcome IN (${list(SANCTIONS)})),
  outcome TEXT NOT NULL CHECK (outcome IN (${list(OUTCOMES)})),
  review_due_on TEXT NOT NULL ${dateCheck('review_due_on')},
  notes TEXT,
  -- Who carried out the check (they can't be removed from the practice while this names them).
  checked_by INTEGER REFERENCES users(id),
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (risk_level <> 'high' OR edd_done = 1)
) STRICT;
CREATE INDEX aml_checks_client ON aml_checks(client_id, checked_on, id);
CREATE INDEX aml_checks_review ON aml_checks(review_due_on);
CREATE INDEX aml_checks_checked_by ON aml_checks(checked_by) WHERE checked_by IS NOT NULL;
`)
  }
}
