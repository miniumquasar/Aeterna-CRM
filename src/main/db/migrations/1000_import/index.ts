/**
 * Migrations for the import domain: ids 1000 to 1099 ('1000_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1001Import } from './1001_import'
import { migration1002PlanDateCheck } from './1002_plan_date_check'
import { migration1003ImportHeldRows } from './1003_import_held_rows'

export const importMigrations: readonly Migration[] = [migration1001Import, migration1002PlanDateCheck, migration1003ImportHeldRows]
