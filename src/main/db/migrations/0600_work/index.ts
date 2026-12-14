/**
 * Migrations for the work (and billing) domain: ids 0600 to 0699 ('0600_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0601Work } from './0601_work'

export const workMigrations: readonly Migration[] = [migration0601Work]
