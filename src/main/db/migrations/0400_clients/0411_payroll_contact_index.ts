/**
 * Removing a contact clears it as the payroll contact of the client's PAYE
 * schemes (`payroll_contact_id`, ON DELETE SET NULL in 0410_client_registers),
 * and SQLite finds those schemes by `payroll_contact_id`: with no index that
 * scans the whole table on every contact delete, including each contact a
 * client delete takes with it (R-11). This indexes the payroll contact. Most
 * schemes name none, so the index leaves those out, as notifications_client
 * does; an equality look-up on payroll_contact_id still uses it.
 *
 * Nothing else changes.
 */
import type { Migration } from '../../migrate'

export const migration0411PayrollContactIndex: Migration = {
  id: '0411_payroll_contact_index',
  up(db) {
    db.exec(`
CREATE INDEX payroll_schemes_contact ON payroll_schemes(payroll_contact_id) WHERE payroll_contact_id IS NOT NULL;
`)
  }
}
