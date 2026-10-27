/**
 * Migrations for the compliance domain: ids 0500 to 0599 ('0500_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0501Compliance } from './0501_compliance'

export const complianceMigrations: readonly Migration[] = [migration0501Compliance]
