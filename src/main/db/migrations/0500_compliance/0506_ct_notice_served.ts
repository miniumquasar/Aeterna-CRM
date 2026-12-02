/**
 * HMRC's notice to file (OD-54, the owner's correction to row 12 on 23 Nov
 * 2026; docs/07_Onboarding_Corrections.md §36.7): accounting_periods gains a
 * nullable civil date `ct_notice_served_on`, the day HMRC's notice to deliver
 * a company tax return (CT603) was served for the period. FA 1998 Sch 18
 * para 14(1)(d) puts a CT600 never before 3 months after that day, and the
 * owner chose to record the date on the accounting period; the deadline rules
 * use it when it is there (P7.46c) and ignore the limb when it is not, as it
 * can only make a date later.
 *
 * The column is added with the same CHECK as the table's other dates
 * (dateCheck(), src/main/db/sql.ts): NULL, or a real date written
 * YYYY-MM-DD. SQLite checks a CHECK on an added column against the rows
 * already there, and they all read NULL, so nothing is rebuilt and no
 * existing row is touched. Nothing else changes: the table's instant
 * triggers (0505) cover only its `*_at` columns.
 */
import type { Migration } from '../../migrate'
import { dateCheck } from '../../sql'

export const migration0506CtNoticeServed: Migration = {
  id: '0506_ct_notice_served',
  up(db) {
    db.exec(`
-- The day HMRC's notice to file (CT603) was served (FA 1998 Sch 18 para 14(1)(d)).
ALTER TABLE accounting_periods ADD COLUMN ct_notice_served_on TEXT ${dateCheck('ct_notice_served_on')};
`)
  }
}
