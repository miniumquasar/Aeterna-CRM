/**
 * Migrations for the aml (and issues) domain: ids 0700 to 0799 ('0700_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration0701AmlChecks } from './0701_aml_checks'
import { migration0702IssueNotes } from './0702_issue_notes'
import { migration0703InstantShape } from './0703_instant_shape'
import { migration0704IssueParams } from './0704_issue_params'

export const amlMigrations: readonly Migration[] = [migration0701AmlChecks, migration0702IssueNotes, migration0703InstantShape, migration0704IssueParams]
