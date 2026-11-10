/**
 * The optional second factor at sign-in, a time-based one-time code (TOTP,
 * RFC 6238), for OD-33 (b) (07 §26.4 `Gov-Client-Multi-Factor`, §31 item 5;
 * PRD GAP-06 and GAP-21):
 *
 *  - user_totp: at most one row per person. The shared secret is sealed
 *    with field-crypto (context 'user_totp.secret'). `confirmed_at` is null
 *    while the person is still setting it up (the secret is shown once and
 *    a first code has not been typed yet); once set, the second factor is
 *    on and sign-in asks for a code. `last_used_step` is the 30-second time
 *    step of the last code accepted, so the same code is never accepted
 *    twice. `reference` is a random id for this factor, made when it is set
 *    up and never reused; HMRC's Multi-Factor header carries a hash of it as
 *    its unique-reference, never the secret. Turning the second factor off
 *    deletes the row; setting it up again makes a new secret and reference.
 *  - sessions.second_factor_at: when this session's code was checked; null
 *    for a session signed in with a password only. The Multi-Factor header
 *    is sent, with this as its timestamp, only when it is set.
 *
 * Removing a person removes their second factor (CASCADE: it is personal,
 * like their sessions). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, encryptedCheck } from '../../sql'

export const migration0102Totp: Migration = {
  id: '0102_totp',
  up(db) {
    db.exec(`
CREATE TABLE user_totp (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Sealed with field-crypto, context 'user_totp.secret'.
  secret_enc TEXT NOT NULL ${encryptedCheck('secret_enc')},
  -- Null while being set up; the second factor is on once set.
  confirmed_at TEXT,
  -- The 30-second step (Unix seconds / 30) of the last code accepted.
  last_used_step INTEGER CHECK (last_used_step IS NULL OR last_used_step >= 0),
  -- A random id for this factor; the Multi-Factor header sends a hash of it.
  reference TEXT NOT NULL UNIQUE CHECK (length(reference) >= 32),
  ${TIMESTAMPS},
  CHECK (last_used_step IS NULL OR confirmed_at IS NOT NULL)
) STRICT;
ALTER TABLE sessions ADD COLUMN second_factor_at TEXT;
`)
  }
}
