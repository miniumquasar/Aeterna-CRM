/**
 * The identity confirmation's fingerprint, on its relationship (OD-72 (b),
 * 07 §27.1 identity, §27.2):
 *
 *  - hmrc_relationships.identity_confirmed_fp: the fingerprint of the
 *    identifier (the VRN or NINO, as `identifier_fp` keeps it: a keyed HMAC,
 *    64 hex digits) the confirmation in `identity_confirmed_by` and `_at` was
 *    given for. Null until a person confirms. A row is confirmed for the
 *    number it holds now exactly when `identity_confirmed_fp = identifier_fp`,
 *    so a changed number needs a new confirmation.
 *
 * Until now that fingerprint was kept in the `hmrc` settings map
 * `identity_confirmations` (`"<environment>:<clientId>:<service>"` to the
 * fingerprint), which no document described and which outlived a deleted
 * client. Each entry is copied to the client's confirmed rows of that
 * environment and service, and the map is removed. An entry with no such row
 * is dropped, and a confirmation the map has no fingerprint for is cleared
 * (with its place on the pilot list): either way the client is simply asked
 * again before HMRC feeds its deadlines. `vat_filers` stays in settings: it
 * belongs to a VAT number, not to a relationship.
 *
 * 1212 is released, and a CHECK across columns can't be added to a table that
 * exists without rebuilding it, so triggers hold the rule for new writes:
 *
 *  - a confirmation time never stands without its fingerprint. A write that
 *    gives the time and no fingerprint is a confirmation of the number the
 *    row holds, so the row's `identifier_fp` is filled in; with no number to
 *    confirm it is refused, as is clearing the fingerprint under a time;
 *  - a row goes on the pilot list (`feeds_deadlines` from 0 to 1, or a new
 *    row with 1) only when it is confirmed for the number it holds. A number
 *    that changes later leaves the row on the list; it feeds nothing until
 *    it is confirmed again, which the fact source checks on every read.
 */
import type { Migration } from '../../migrate'

const GROUP = 'hmrc'
const KEY = 'identity_confirmations'
const ENTRY = /^(sandbox|production):([1-9][0-9]*):(MTD-VAT|MTD-IT)$/
const FINGERPRINT = /^[0-9a-f]{64}$/

const NO_FINGERPRINT = 'An HMRC identity confirmation needs the fingerprint of the number it was given for.'
const NOT_CONFIRMED = 'HMRC can’t feed a client’s deadlines before its identity is confirmed for the number it has now.'

function storedConfirmations(value: string | undefined): Array<[string, unknown]> {
  if (value === undefined) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.entries(parsed) : []
  } catch {
    return []
  }
}

export const migration1231HmrcIdentityFp: Migration = {
  id: '1231_hmrc_identity_fp',
  up(db, log) {
    db.exec(`
ALTER TABLE hmrc_relationships ADD COLUMN identity_confirmed_fp TEXT
  CHECK (identity_confirmed_fp IS NULL OR (length(identity_confirmed_fp) = 64 AND identity_confirmed_fp NOT GLOB '*[^0-9a-f]*'));
`)

    // The stored confirmations move to their rows, before the triggers exist.
    const entries = storedConfirmations(db.prepare('SELECT value FROM settings WHERE "group" = ? AND key = ?').pluck().get(GROUP, KEY) as string | undefined)
    const carry = db.prepare(
      'UPDATE hmrc_relationships SET identity_confirmed_fp = ? WHERE environment = ? AND client_id = ? AND service = ? AND identity_confirmed_at IS NOT NULL'
    )
    let carried = 0
    let dropped = 0
    for (const [key, fp] of entries) {
      const m = ENTRY.exec(key)
      const changes = m !== null && typeof fp === 'string' && FINGERPRINT.test(fp) ? carry.run(fp, m[1], Number(m[2]), m[3]).changes : 0
      if (changes > 0) carried += 1
      else dropped += 1
    }
    const cleared = db
      .prepare(
        `UPDATE hmrc_relationships SET identity_confirmed_by = NULL, identity_confirmed_at = NULL, feeds_deadlines = 0
         WHERE identity_confirmed_at IS NOT NULL AND identity_confirmed_fp IS NULL`
      )
      .run().changes
    db.prepare('DELETE FROM settings WHERE "group" = ? AND key = ?').run(GROUP, KEY)

    db.exec(`
-- A confirmation time never stands without its fingerprint.
CREATE TRIGGER hmrc_relationships_identity_fp_insert BEFORE INSERT ON hmrc_relationships
WHEN NEW.identity_confirmed_at IS NOT NULL AND NEW.identity_confirmed_fp IS NULL AND NEW.identifier_fp IS NULL
BEGIN SELECT RAISE(ABORT, '${NO_FINGERPRINT}'); END;
CREATE TRIGGER hmrc_relationships_identity_fp_time BEFORE UPDATE OF identity_confirmed_at ON hmrc_relationships
WHEN NEW.identity_confirmed_at IS NOT NULL AND NEW.identity_confirmed_fp IS NULL AND NEW.identifier_fp IS NULL
BEGIN SELECT RAISE(ABORT, '${NO_FINGERPRINT}'); END;
CREATE TRIGGER hmrc_relationships_identity_fp_clear BEFORE UPDATE OF identity_confirmed_fp ON hmrc_relationships
WHEN NEW.identity_confirmed_at IS NOT NULL AND NEW.identity_confirmed_fp IS NULL
BEGIN SELECT RAISE(ABORT, '${NO_FINGERPRINT}'); END;
-- A time written with no fingerprint confirms the number the row holds.
CREATE TRIGGER hmrc_relationships_identity_fp_insert_fill AFTER INSERT ON hmrc_relationships
WHEN NEW.identity_confirmed_at IS NOT NULL AND NEW.identity_confirmed_fp IS NULL
BEGIN UPDATE hmrc_relationships SET identity_confirmed_fp = NEW.identifier_fp WHERE id = NEW.id; END;
CREATE TRIGGER hmrc_relationships_identity_fp_time_fill AFTER UPDATE OF identity_confirmed_at ON hmrc_relationships
WHEN NEW.identity_confirmed_at IS NOT NULL AND NEW.identity_confirmed_fp IS OLD.identity_confirmed_fp AND NEW.identifier_fp IS NOT NULL
BEGIN UPDATE hmrc_relationships SET identity_confirmed_fp = NEW.identifier_fp WHERE id = NEW.id; END;
-- A row goes on the pilot list only when it is confirmed for the number it holds.
CREATE TRIGGER hmrc_relationships_feed_insert BEFORE INSERT ON hmrc_relationships
WHEN NEW.feeds_deadlines = 1 AND (NEW.identifier_fp IS NULL OR NEW.identity_confirmed_at IS NULL OR coalesce(NEW.identity_confirmed_fp, NEW.identifier_fp) <> NEW.identifier_fp)
BEGIN SELECT RAISE(ABORT, '${NOT_CONFIRMED}'); END;
CREATE TRIGGER hmrc_relationships_feed_update BEFORE UPDATE OF feeds_deadlines ON hmrc_relationships
WHEN NEW.feeds_deadlines = 1 AND OLD.feeds_deadlines = 0 AND (NEW.identity_confirmed_fp IS NULL OR NEW.identifier_fp IS NULL OR NEW.identity_confirmed_fp <> NEW.identifier_fp)
BEGIN SELECT RAISE(ABORT, '${NOT_CONFIRMED}'); END;
`)

    const line = `Migration 1231_hmrc_identity_fp: ${carried} HMRC identity confirmation(s) moved to their relationship; ${dropped} with no confirmed relationship dropped; ${cleared} confirmed relationship(s) with no stored fingerprint cleared, to be confirmed again.`
    if (dropped + cleared > 0) log.warn(line)
    else log.info(line)
  }
}
