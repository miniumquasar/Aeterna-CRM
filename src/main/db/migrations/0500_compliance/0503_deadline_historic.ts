/**
 * Historic periods (OD-21 (b); docs/07_Onboarding_Corrections.md §6):
 * deadlines gains a yes/no `historic` flag for a period that is open with no
 * known outcome, such as one the master workbook archived without a filing
 * date. A historic row keeps `status = 'open'`, so the three status CHECKs
 * and the UNIQUE key of 0501_compliance hold unchanged, and the key still
 * stops the rules generating a duplicate of it. Reads hide it from every
 * open list (openWhere() in src/main/records/compliance/deadlines.ts).
 *
 * A partial index finds a client's historic rows, by period, for its file.
 * Every existing row reads 0; nothing else is changed. 0502 is left for
 * P1.39's tax-year check.
 */
import type { Migration } from '../../migrate'

export const migration0503DeadlineHistoric: Migration = {
  id: '0503_deadline_historic',
  up(db) {
    db.exec(`
ALTER TABLE deadlines ADD COLUMN historic INTEGER NOT NULL DEFAULT 0 CHECK (historic IN (0, 1));
CREATE INDEX deadlines_historic ON deadlines(client_id, period_end) WHERE historic = 1;
`)
  }
}
