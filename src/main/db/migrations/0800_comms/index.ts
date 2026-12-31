/**
 * Migrations for the comms (and documents) domain: ids 0800 to 0899 ('0800_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0801Comms } from './0801_comms'
import { migration0802HmrcAuthorisationTemplate } from './0802_hmrc_authorisation_template'
import { migration0803OnboardingTemplate } from './0803_onboarding_template'

export const commsMigrations: readonly Migration[] = [migration0801Comms, migration0802HmrcAuthorisationTemplate, migration0803OnboardingTemplate]
