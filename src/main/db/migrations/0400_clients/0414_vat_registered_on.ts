/**
 * The VAT registration date (OD-35 (a); C8.3; docs/07_Onboarding_Corrections.md
 * §30.4, §32): clients gains a nullable civil date `vat_registered_on`, the
 * date from which a VAT-registered client is registered. It is the VAT known
 * fact HMRC's agent services ask for, and the onboarding gap "VAT
 * registration date" (P8.23b) is raised from it when the VAT service is on.
 *
 * The column is added with the same CHECK as every other civil date
 * (dateCheck(), src/main/db/sql.ts): NULL, or a real date written YYYY-MM-DD.
 * SQLite checks a CHECK on an added column against the rows already there,
 * and they all read NULL, so nothing is rebuilt and no user data is touched.
 * 0411–0413 are Phase 1's; this is the next free id in the clients range.
 */
import type { Migration } from '../../migrate'
import { dateCheck } from '../../sql'

export const migration0414VatRegisteredOn: Migration = {
  id: '0414_vat_registered_on',
  up(db) {
    db.exec(`ALTER TABLE clients ADD COLUMN vat_registered_on TEXT ${dateCheck('vat_registered_on')};`)
  }
}
