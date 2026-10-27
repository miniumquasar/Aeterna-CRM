/**
 * The references domain's tables:
 *
 *   practice_identifiers    the firm's own references beyond the firm record
 *                           (agent codes, AML supervision, ICO, insurance, …)
 *                           with the dates their renewals fall due
 *   client_identifiers      every client reference beyond the client record
 *                           and its registers (CIS, EORI, TRS, CGT, SDLT, …)
 *   agent_authorisations    one row per client per tax service: method,
 *                           status, dates, and the posted code sealed under
 *                           the vault key
 *   vault_keys              the passphrase's verifier and key-derivation
 *                           settings, one row per passphrase version; never
 *                           the key or the passphrase
 *   credential_consents     a client's written permission for the practice
 *                           to hold their government sign-in: a record the
 *                           practice must keep (no CASCADE), naming the
 *                           person who recorded it (they can't be removed)
 *   credential_vault        stored logins, the practice's own and clients'
 *   credential_secrets      each login's secrets (password, recovery words,
 *                           backup codes, …), AES-256-GCM under the vault
 *                           key ('vault1:' + base64(iv ‖ tag ‖ ciphertext))
 *
 * Kinds, services and statuses are checked in code (src/shared/domain/
 * reference-types.ts); the CHECK constraints are the last line of defence.
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const AUTH_STATUSES = ['not_requested', 'requested', 'code_posted', 'active', 'expired', 'removed'] as const
const AUTH_METHODS = ['asa_request', 'online_code', 'form_64_8', 'auth_code', 'other'] as const
const CONSENT_METHODS = ['signed_agreement', 'engagement_letter', 'email', 'in_person', 'other'] as const
const SECRET_FIELDS = ['password', 'recovery_word', 'backup_codes', 'memorable_info', 'pin', 'other'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
/** A CHECK that `column` is null or a value sealed by the vault ('vault1:…'). */
const vaultSealed = (column: string): string => `CHECK (${column} IS NULL OR ${column} GLOB 'vault[0-9]*:*')`

export const migration0901References: Migration = {
  id: '0901_references',
  up(db) {
    db.exec(`
CREATE TABLE practice_identifiers (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (length(kind) > 0),
  value TEXT NOT NULL CHECK (length(trim(value)) BETWEEN 1 AND 200),
  issuer TEXT,
  context TEXT,
  issued_on TEXT ${dateCheck('issued_on')},
  renewal_due TEXT ${dateCheck('renewal_due')},
  valid_to TEXT ${dateCheck('valid_to')},
  -- 'invalid' or 'unusual' with the sentence, when the value doesn't pass its check.
  note_verdict TEXT CHECK (note_verdict IS NULL OR note_verdict IN ('invalid', 'unusual')),
  note TEXT,
  notes TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (kind, value)
) STRICT;
CREATE INDEX practice_identifiers_renewal ON practice_identifiers(renewal_due) WHERE renewal_due IS NOT NULL;

CREATE TABLE client_identifiers (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (length(kind) > 0),
  value TEXT NOT NULL CHECK (length(trim(value)) BETWEEN 1 AND 200),
  issuer TEXT,
  context TEXT,
  issued_on TEXT ${dateCheck('issued_on')},
  valid_to TEXT ${dateCheck('valid_to')},
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  note_verdict TEXT CHECK (note_verdict IS NULL OR note_verdict IN ('invalid', 'unusual')),
  note TEXT,
  notes TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (client_id, kind, value)
) STRICT;
CREATE INDEX client_identifiers_client ON client_identifiers(client_id);
CREATE INDEX client_identifiers_value ON client_identifiers(value);

CREATE TABLE agent_authorisations (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (length(service) > 0),
  method TEXT CHECK (method IS NULL OR method IN (${list(AUTH_METHODS)})),
  status TEXT NOT NULL DEFAULT 'not_requested' CHECK (status IN (${list(AUTH_STATUSES)})),
  requested_on TEXT ${dateCheck('requested_on')},
  code_posted_on TEXT ${dateCheck('code_posted_on')},
  code_received_on TEXT ${dateCheck('code_received_on')},
  authorised_on TEXT ${dateCheck('authorised_on')},
  expires_on TEXT ${dateCheck('expires_on')},
  removed_on TEXT ${dateCheck('removed_on')},
  -- The code HMRC posted, sealed under the vault key, until the authorisation is active.
  code_enc TEXT ${vaultSealed('code_enc')},
  code_key_version INTEGER REFERENCES vault_keys(version),
  notes TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (client_id, service),
  CHECK ((code_enc IS NULL) = (code_key_version IS NULL))
) STRICT;
CREATE INDEX agent_authorisations_waiting ON agent_authorisations(status, expires_on);

CREATE TABLE vault_keys (
  version INTEGER PRIMARY KEY,
  kdf TEXT NOT NULL CHECK (kdf = 'scrypt'),
  salt TEXT NOT NULL,
  n INTEGER NOT NULL,
  r INTEGER NOT NULL,
  p INTEGER NOT NULL,
  verifier TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE credential_consents (
  id INTEGER PRIMARY KEY,
  -- No CASCADE: a client's permission record is kept.
  client_id INTEGER NOT NULL REFERENCES clients(id),
  given_on TEXT NOT NULL ${dateCheck('given_on')},
  method TEXT NOT NULL CHECK (method IN (${list(CONSENT_METHODS)})),
  evidence TEXT,
  scope TEXT,
  notes TEXT,
  -- Who recorded it (they can't be removed from the practice while this names them).
  recorded_by INTEGER REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  withdrawn_on TEXT ${dateCheck('withdrawn_on')},
  withdrawn_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK ((withdrawn_on IS NULL) = (withdrawn_by IS NULL))
) STRICT;
CREATE INDEX credential_consents_client ON credential_consents(client_id);
CREATE UNIQUE INDEX credential_consents_one_active ON credential_consents(client_id) WHERE withdrawn_on IS NULL;

CREATE TABLE credential_vault (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL CHECK (owner IN ('client', 'practice')),
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('government_sign_in', 'other')),
  platform TEXT NOT NULL CHECK (length(trim(platform)) BETWEEN 1 AND 120),
  login_id TEXT,
  url TEXT,
  notes TEXT,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((owner = 'client') = (client_id IS NOT NULL))
) STRICT;
CREATE INDEX credential_vault_client ON credential_vault(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX credential_vault_kind ON credential_vault(kind);

CREATE TABLE credential_secrets (
  id INTEGER PRIMARY KEY,
  credential_id INTEGER NOT NULL REFERENCES credential_vault(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN (${list(SECRET_FIELDS)})),
  label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 60),
  secret_enc TEXT NOT NULL CHECK (secret_enc GLOB 'vault[0-9]*:*'),
  key_version INTEGER NOT NULL REFERENCES vault_keys(version),
  reveal_count INTEGER NOT NULL DEFAULT 0 CHECK (reveal_count >= 0),
  last_revealed_at TEXT,
  last_revealed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  UNIQUE (credential_id, field, label)
) STRICT;
CREATE INDEX credential_secrets_credential ON credential_secrets(credential_id);
`)
  }
}
