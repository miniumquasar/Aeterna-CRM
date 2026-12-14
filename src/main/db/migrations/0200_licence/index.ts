/**
 * Migrations for the licence domain: ids 0200 to 0299 ('0200_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0201Licence } from './0201_licence'

export const licenceMigrations: readonly Migration[] = [migration0201Licence]
