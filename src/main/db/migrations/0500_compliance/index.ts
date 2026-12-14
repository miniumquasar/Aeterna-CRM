/**
 * Migrations for the compliance domain: ids 0500 to 0599 ('0500_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0501Compliance } from './0501_compliance'
import { migration0502TaxYearRule } from './0502_tax_year_rule'
import { migration0503DeadlineHistoric } from './0503_deadline_historic'
import { migration0504InstantShape } from './0504_instant_shape'
import { migration0505AccountingPeriods } from './0505_accounting_periods'
import { migration0506CtNoticeServed } from './0506_ct_notice_served'

export const complianceMigrations: readonly Migration[] = [migration0501Compliance, migration0502TaxYearRule, migration0503DeadlineHistoric, migration0504InstantShape, migration0505AccountingPeriods, migration0506CtNoticeServed]
