/**
 * Migrations for the compliance domain: ids 0500 to 0599 ('0500_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 *
 * 0502 is reserved for P1.39 (docs/06_Plan.md).
 */
import type { Migration } from '../../migrate'
import { migration0501Compliance } from './0501_compliance'
import { migration0503DeadlineHistoric } from './0503_deadline_historic'

export const complianceMigrations: readonly Migration[] = [migration0501Compliance, migration0503DeadlineHistoric]
