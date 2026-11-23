/**
 * The clients domain's migrations (0400–0499), oldest first. Add a file per
 * migration in this folder and list it here; ids must be in this range.
 * Tables may reference core tables and lower-numbered domains only.
 *
 * 0401–0409 are left free (the core migration tests use 0401 for a fixture).
 */
import type { Migration } from '../../migrate'
import { migration0410ClientRegisters } from './0410_client_registers'
import { migration0411PayrollContactIndex } from './0411_payroll_contact_index'
import { migration0412TaxYearRule } from './0412_tax_year_rule'
import { migration0413CapitalSign } from './0413_capital_sign'
import { migration0414VatRegisteredOn } from './0414_vat_registered_on'
import { migration0415ClientStopDates } from './0415_client_stop_dates'

export const clientsMigrations: readonly Migration[] = [migration0410ClientRegisters, migration0411PayrollContactIndex, migration0412TaxYearRule, migration0413CapitalSign, migration0414VatRegisteredOn, migration0415ClientStopDates]
