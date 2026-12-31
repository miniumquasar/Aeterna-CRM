/**
 * Migrations for the intake domain (enquiries, block 11C; onboarding, block 11G): ids 1400 to 1499 ('1400_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1401Enquiries } from './1401_enquiries'
import { migration1402Onboarding } from './1402_onboarding'

export const intakeMigrations: readonly Migration[] = [migration1401Enquiries, migration1402Onboarding]
