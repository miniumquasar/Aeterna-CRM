/**
 * Migrations for the files domain (client folders, the index of their files, their scans and tags; block 11B): ids 1300 to 1399 ('1300_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1301ClientFiles } from './1301_client_files'
import { migration1302FileTags } from './1302_file_tags'

export const filesMigrations: readonly Migration[] = [migration1301ClientFiles, migration1302FileTags]
