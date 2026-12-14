/**
 * The stop dates (OD-46 part 4; C15.18; docs/07_Onboarding_Corrections.md
 * §36.5, "two dates, not one"): clients gains two nullable civil dates.
 *
 * - `ceased_on`: the day the business ceased to exist: struck off or
 *   dissolved, or for an unincorporated business its final cessation, with no
 *   further returns expected.
 * - `trading_ceased_on`: the day trading stopped; the company is still on the
 *   register, so its accounts and confirmation statements are still due.
 *
 * Both are separate from `relationship_ended_on` (the AML relationship's end)
 * and from `company_status` (overwritten by the daily Companies House check).
 * Neither is written by `clients.update`: only the clients domain's
 * `setStopDates()` sets them (P7.39), which also checks that `ceased_on` is
 * not before incorporation and at most 366 days ahead.
 *
 * Each column is added with the same CHECK as every other civil date
 * (dateCheck(), src/main/db/sql.ts): NULL, or a real date written YYYY-MM-DD.
 * SQLite checks a CHECK on an added column against the rows already there,
 * and they all read NULL, so nothing is rebuilt and no user data is touched.
 */
import type { Migration } from '../../migrate'
import { dateCheck } from '../../sql'

export const migration0415ClientStopDates: Migration = {
  id: '0415_client_stop_dates',
  up(db) {
    db.exec(`
      ALTER TABLE clients ADD COLUMN ceased_on TEXT ${dateCheck('ceased_on')};
      ALTER TABLE clients ADD COLUMN trading_ceased_on TEXT ${dateCheck('trading_ceased_on')};
    `)
  }
}
