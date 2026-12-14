/**
 * Migrations for the references (and vault) domain: ids 0900 to 0999 ('0900_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0901References } from './0901_references'
import { migration0902InstantShape } from './0902_instant_shape'

export const referencesMigrations: readonly Migration[] = [migration0901References, migration0902InstantShape]
