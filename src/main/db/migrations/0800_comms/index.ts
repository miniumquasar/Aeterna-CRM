/**
 * Migrations for the comms (and documents) domain: ids 0800 to 0899 ('0800_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0801Comms } from './0801_comms'

export const commsMigrations: readonly Migration[] = [migration0801Comms]
