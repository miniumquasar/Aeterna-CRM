/**
 * Every `CHECK (c IN ('…', …))` list in the migrated schema agrees with the
 * TypeScript the rest of the app uses for that column (P1.27; GAP-SC-02).
 *
 * Migrations keep their value lists module-private (`CLIENT_TYPES` in
 * 0001_core.ts, `DEADLINE_KINDS` in 0501_compliance.ts, …), because a released
 * migration must never change when a shared file does (CLAUDE.md, *Schema
 * changes only through migrations*). So nothing ties the database's list to the
 * union the services and screens type the column with, and the two can drift:
 * a value the app writes that the CHECK refuses, or a value the CHECK allows
 * that the app can't show. This test reads the lists back from a freshly
 * migrated database and compares each with its counterpart:
 *
 *  - SHARED: an exported array in src/shared; the values must be the same
 *    (order doesn't matter).
 *  - UNIONS: a type union in src/shared with no exported array. The test holds
 *    the values, and `all<U>()` refuses to compile unless they are exactly the
 *    union's members, so the union and the CHECK are compared through it.
 *  - MAIN_ONLY: values the main process alone reads and writes, with no shared
 *    type to compare with, each with the reason. This list only shrinks
 *    (docs/06_Plan.md, rule 8): export a type for a column and move it up.
 *
 * A column whose CHECK is in none of the three fails, as does an entry whose
 * column has gone. A column with more than one list (a row-level CHECK that
 * narrows it) is compared on its widest, and each narrower list must be a
 * subset. Lists of numbers (`IN (0, 1)`) are flags, not unions, and are left out.
 *
 * A mismatch is fixed by a new migration in the owning domain's range, or by
 * correcting the shared type, never by editing a released migration.
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import type { AuditActor } from '@shared/contracts/aml'
import { AML_CHECK_KINDS, CDD_OUTCOMES, ID_EVIDENCE_TYPES, ISSUE_SEVERITIES, ISSUE_STATUSES, PEP_OUTCOMES, RISK_LEVELS, SANCTIONS_OUTCOMES, VERIFICATION_METHODS } from '@shared/domain/aml'
import type { SignInKind } from '@shared/contracts/analytics'
import type { SignInOutcome } from '@shared/contracts/auth'
import { BACKUP_CLIENT_FOLDERS, type BackupKind, type RecoverySheetStatus } from '@shared/contracts/backup'
import {
  CLIENT_TYPES,
  CONTACT_ROLES,
  DECLARATION_STATUSES,
  IDV_STATUSES,
  INCOME_SOURCE_KINDS,
  LINK_KINDS,
  MEMBER_KINDS,
  OTHER_NAME_KINDS,
  PAYROLL_FREQUENCIES,
  PAYROLL_STATUSES,
  RTI_STATUSES,
  SA_STATUSES,
  SERVICE_FREQUENCIES,
  VAT_SCHEMES,
  VAT_STAGGERS,
} from '@shared/domain/clients'
import { COMM_CHANNELS, COMM_DIRECTIONS, COMM_STATUSES, DOCUMENT_CATEGORIES, SENT_VIA, TEMPLATE_CHANNELS } from '@shared/domain/comms'
import {
  ACCOUNTING_PERIOD_CHANGES,
  ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS,
  ACCOUNTING_PERIOD_ORIGINS,
  ACCOUNTING_PERIOD_SCOPES,
  DEADLINE_STATUSES,
  SUBMISSION_OUTCOMES,
  type DeadlineRow,
  type MarkGapInput,
} from '@shared/contracts/compliance'
import {
  HMRC_AGENT_SERVICES,
  HMRC_AGENT_TYPES,
  HMRC_ENVIRONMENT_NAMES,
  HMRC_PAYMENT_REGIMES,
  type HmrcApiLogEntryInfo,
  type HmrcConnectionState,
  type HmrcItsaBusinessInfo,
  type HmrcItsaBusinessType,
  type HmrcItsaEstimateInfo,
  type HmrcItsaObligationInfo,
  type HmrcPaymentStatus,
  type HmrcRefreshClientResult,
  type HmrcRelationshipState,
  type HmrcRequestStatus,
  type HmrcVatObligationStatus,
  type HmrcVatReturnState,
} from '@shared/contracts/hmrc'
import type { HeldRowKind, HeldRowStatus, ImportBatchStatus } from '@shared/contracts/import'
import type { NotificationAudience, NotificationDoneReason, NotificationSeverity } from '@shared/contracts/insights'
import type { AssistantMessage, ChChange } from '@shared/contracts/integrations'
import { CH_CHANGE_CATEGORIES } from '@shared/domain/companies-house'
import type { LicenceKeyRecord } from '@shared/contracts/licence'
import { IDENTIFIER_STATUSES, type VaultEntry } from '@shared/contracts/references'
import { INVOICE_KINDS, INVOICE_STATUSES, RECEIPT_METHODS, TASK_PRIORITIES, TASK_STATUSES, VAT_RATES, WIP_KINDS } from '@shared/domain/work'
import { CLIENT_STATUSES } from '@shared/domain/client-status'
import { CLIENT_FILE_SOURCES, CLIENT_FILE_STATES, FILE_FOLDER_KINDS, FILE_SCAN_CAUSES, FILE_TAG_COLOURS, FILE_TAG_KINDS } from '@shared/domain/files'
import { DEADLINE_KINDS, HMRC_SUBMISSION_KINDS, ITSA_YEAR_STATUSES } from '@shared/domain/deadlines'
import { ENQUIRY_ENTRY_KINDS, ENQUIRY_SOURCES, ENQUIRY_STATUSES, LOST_REASONS } from '@shared/domain/intake'
import { GROUP_ITEM_STATES, GROUP_STATES, LEFT_OUT_FOR, PAUSED_FOR } from '@shared/domain/group-messages'
import { MAIL_FOLDERS, MAIL_SECURITIES, MAIL_SERVICES } from '@shared/domain/mailboxes'
import { LETTER_KINDS, LETTER_STATES } from '@shared/domain/letters'
import { ONBOARDING_STATES, STEP_ASKED, STEP_KINDS, STEP_STATES } from '@shared/domain/onboarding'
import { MESSAGE_CHANNELS, MESSAGE_FILE_STATES, MESSAGE_PARTS, MESSAGE_SOURCES, MESSAGE_STATES, MESSAGE_WAITS, SENDER_RULES } from '@shared/domain/messages'
import { AUTHORISATION_METHODS, AUTHORISATION_STATUSES, CONSENT_METHODS, LOGIN_KINDS, SECRET_FIELDS } from '@shared/domain/reference-types'
import type { ReferenceVerdict } from '@shared/domain/references'
import { ROLES } from '@shared/domain/roles'

/** Columns typed by an exported array in src/shared. */
const SHARED: Record<string, readonly string[]> = {
  'accounting_periods.change': ACCOUNTING_PERIOD_CHANGES,
  'accounting_periods.limit_exception': ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS,
  'accounting_periods.origin': ACCOUNTING_PERIOD_ORIGINS,
  'accounting_periods.scope': ACCOUNTING_PERIOD_SCOPES,
  'agent_authorisations.method': AUTHORISATION_METHODS,
  'agent_authorisations.status': AUTHORISATION_STATUSES,
  'aml_checks.id_type': ID_EVIDENCE_TYPES,
  'aml_checks.kind': AML_CHECK_KINDS,
  'aml_checks.outcome': CDD_OUTCOMES,
  'aml_checks.pep_outcome': PEP_OUTCOMES,
  'aml_checks.risk_level': RISK_LEVELS,
  'aml_checks.sanctions_outcome': SANCTIONS_OUTCOMES,
  'aml_checks.verification_method': VERIFICATION_METHODS,
  'backups.client_folders': BACKUP_CLIENT_FOLDERS,
  'ch_changes.category': CH_CHANGE_CATEGORIES,
  'client_contacts.idv_status': IDV_STATUSES,
  'client_contacts.role': CONTACT_ROLES,
  'client_files.source': CLIENT_FILE_SOURCES,
  'client_files.state': CLIENT_FILE_STATES,
  'client_identifiers.status': IDENTIFIER_STATUSES,
  'client_income_sources.kind': INCOME_SOURCE_KINDS,
  'client_links.kind': LINK_KINDS,
  'client_members.kind': MEMBER_KINDS,
  'client_other_names.kind': OTHER_NAME_KINDS,
  'client_services.frequency': SERVICE_FREQUENCIES,
  'clients.status': CLIENT_STATUSES,
  'clients.type': CLIENT_TYPES,
  'clients.vat_scheme': VAT_SCHEMES,
  'clients.vat_stagger': VAT_STAGGERS,
  'communication_files.part': MESSAGE_PARTS,
  'communications.channel': COMM_CHANNELS,
  'communications.direction': COMM_DIRECTIONS,
  'communications.sent_via': SENT_VIA,
  'communications.status': COMM_STATUSES,
  'credential_consents.method': CONSENT_METHODS,
  'credential_secrets.field': SECRET_FIELDS,
  'credential_vault.kind': LOGIN_KINDS,
  'data_issues.severity': ISSUE_SEVERITIES,
  'data_issues.status': ISSUE_STATUSES,
  'deadlines.kind': DEADLINE_KINDS,
  'deadlines.status': DEADLINE_STATUSES,
  'documents.category': DOCUMENT_CATEGORIES,
  'email_templates.channel': TEMPLATE_CHANNELS,
  'client_onboarding_steps.asked': STEP_ASKED,
  'client_onboarding_steps.kind': STEP_KINDS,
  'client_onboarding_steps.state': STEP_STATES,
  'client_onboardings.state': ONBOARDING_STATES,
  'enquiries.lost_reason': LOST_REASONS,
  'enquiries.source': ENQUIRY_SOURCES,
  'enquiries.status': ENQUIRY_STATUSES,
  'enquiries.type': CLIENT_TYPES,
  'enquiry_entries.direction': COMM_DIRECTIONS,
  'enquiry_entries.kind': ENQUIRY_ENTRY_KINDS,
  'enquiry_entries.moved_to': ENQUIRY_STATUSES,
  'file_folders.kind': FILE_FOLDER_KINDS,
  'file_scans.cause': FILE_SCAN_CAUSES,
  'file_tags.colour': FILE_TAG_COLOURS,
  'file_tags.kind': FILE_TAG_KINDS,
  'hmrc_api_log.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_connections.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_invitations.agent_type': HMRC_AGENT_TYPES,
  'hmrc_invitations.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_invitations.service': HMRC_AGENT_SERVICES,
  'hmrc_payment_journeys.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_payment_journeys.regime': HMRC_PAYMENT_REGIMES,
  'hmrc_relationships.agent_type': HMRC_AGENT_TYPES,
  'hmrc_relationships.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_relationships.service': HMRC_AGENT_SERVICES,
  'hmrc_snapshots.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_snapshots.service': HMRC_AGENT_SERVICES,
  'hmrc_submission_log.kind': HMRC_SUBMISSION_KINDS,
  'hmrc_submission_log.outcome': SUBMISSION_OUTCOMES,
  'hmrc_sync_client_results.environment': HMRC_ENVIRONMENT_NAMES,
  'hmrc_sync_client_results.service': HMRC_AGENT_SERVICES,
  'hmrc_sync_runs.environment': HMRC_ENVIRONMENT_NAMES,
  'invites.role': ROLES,
  'invoice_lines.vat_rate': VAT_RATES,
  'invoices.kind': INVOICE_KINDS,
  'invoices.status': INVOICE_STATUSES,
  'itsa_biss.environment': HMRC_ENVIRONMENT_NAMES,
  'itsa_businesses.environment': HMRC_ENVIRONMENT_NAMES,
  'itsa_calculations.environment': HMRC_ENVIRONMENT_NAMES,
  'itsa_obligations.environment': HMRC_ENVIRONMENT_NAMES,
  'itsa_status.environment': HMRC_ENVIRONMENT_NAMES,
  'itsa_status.status': ITSA_YEAR_STATUSES,
  'group_message_clients.left_out_for': LEFT_OUT_FOR,
  'group_message_clients.state': GROUP_ITEM_STATES,
  'group_messages.channel': MESSAGE_CHANNELS,
  'group_messages.paused_for': PAUSED_FOR,
  'group_messages.state': GROUP_STATES,
  'letter_lines.frequency': SERVICE_FREQUENCIES,
  'letters.kind': LETTER_KINDS,
  'letters.state': LETTER_STATES,
  'mailbox_folders.role': MAIL_FOLDERS,
  'mailboxes.security': MAIL_SECURITIES,
  'mailboxes.service': MAIL_SERVICES,
  'message_files.category': DOCUMENT_CATEGORIES,
  'message_files.part': MESSAGE_PARTS,
  'message_files.state': MESSAGE_FILE_STATES,
  'message_senders.channel': MESSAGE_CHANNELS,
  'message_senders.rule': SENDER_RULES,
  'messages.channel': MESSAGE_CHANNELS,
  'messages.direction': COMM_DIRECTIONS,
  'messages.source': MESSAGE_SOURCES,
  'messages.state': MESSAGE_STATES,
  'messages.waits_for': MESSAGE_WAITS,
  'payroll_scheme_years.rti_status': RTI_STATUSES,
  'payroll_schemes.frequency': PAYROLL_FREQUENCIES,
  'payroll_schemes.status': PAYROLL_STATUSES,
  'pension_schemes.declaration_status': DECLARATION_STATUSES,
  'receipts.method': RECEIPT_METHODS,
  'sa_account_snapshots.environment': HMRC_ENVIRONMENT_NAMES,
  'sa_penalties.environment': HMRC_ENVIRONMENT_NAMES,
  'sa_registrations.status': SA_STATUSES,
  'tasks.priority': TASK_PRIORITIES,
  'tasks.status': TASK_STATUSES,
  'users.role': ROLES,
  'vat_customer_info.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_liabilities.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_obligations.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_payments.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_penalties.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_return_drafts.environment': HMRC_ENVIRONMENT_NAMES,
  'vat_returns.environment': HMRC_ENVIRONMENT_NAMES,
  'wip_entries.kind': WIP_KINDS,
}

type Missing<U, A extends readonly unknown[]> = Exclude<U, A[number]>

/**
 * The values of union U, in full: it compiles only when every argument is a
 * member of U and every member of U is given.
 */
const all =
  <U extends string>() =>
  <const A extends readonly U[]>(...values: A & ([Missing<U, A>] extends [never] ? unknown : { missing: Missing<U, A> })): readonly string[] =>
    values

/** Columns typed by a union in src/shared that has no exported array. */
const UNIONS: Record<string, readonly string[]> = {
  'assistant_messages.role': all<AssistantMessage['role']>()('user', 'assistant'),
  'audit_log.actor_kind': all<AuditActor['kind']>()('user', 'system'),
  'backups.kind': all<BackupKind>()('automatic', 'manual'),
  'ch_changes.source': all<ChChange['source']>()('check', 'stream'),
  'client_identifiers.note_verdict': all<Exclude<ReferenceVerdict, 'valid'>>()('invalid', 'unusual'),
  'credential_vault.owner': all<VaultEntry['owner']>()('client', 'practice'),
  'deadlines.origin': all<DeadlineRow['origin']>()('generated', 'manual', 'imported'),
  'hmrc_api_log.method': all<HmrcApiLogEntryInfo['method']>()('GET', 'POST', 'PUT', 'DELETE'),
  'hmrc_connections.status': all<HmrcConnectionState>()('connected', 'needs_reconnect', 'disconnected'),
  'hmrc_invitations.status': all<HmrcRequestStatus>()('pending', 'accepted', 'rejected', 'expired', 'cancelled', 'deauthorised', 'partialauth'),
  'hmrc_payment_journeys.status': all<HmrcPaymentStatus>()('InProgress', 'Completed', 'Failed'),
  'hmrc_relationships.state': all<HmrcRelationshipState>()(
    'unknown',
    'ok',
    'not_authorised',
    'not_enrolled',
    'insolvent',
    'not_found',
    'invalid_identifier',
    'missing_identifier',
    'no_obligations',
    'shared_identifier',
  ),
  'hmrc_sync_client_results.outcome': all<NonNullable<HmrcRefreshClientResult['clientOutcome']>>()('unchanged', 'applied', 'held', 'shadow', 'failed', 'stopped'),
  'import_batches.status': all<ImportBatchStatus>()('committed', 'undone'),
  'import_held_rows.kind': all<HeldRowKind>()('email', 'login'),
  'import_held_rows.status': all<HeldRowStatus>()('held', 'attributed', 'discarded', 'expired'),
  'itsa_biss.type_of_business': all<Exclude<HmrcItsaBusinessType, 'property_unspecified'>>()('self_employment', 'uk_property', 'foreign_property'),
  'itsa_businesses.accounting_type': all<NonNullable<HmrcItsaBusinessInfo['accountingType']>>()('cash', 'accruals'),
  'itsa_businesses.quarterly_period_type': all<NonNullable<HmrcItsaBusinessInfo['quarterlyPeriodType']>>()('standard', 'calendar'),
  'itsa_businesses.type_of_business': all<HmrcItsaBusinessType>()('self_employment', 'uk_property', 'foreign_property', 'property_unspecified'),
  'itsa_calculations.outcome': all<NonNullable<HmrcItsaEstimateInfo['outcome']>>()('processed', 'error'),
  'itsa_obligations.kind': all<HmrcItsaObligationInfo['kind']>()('quarterly', 'tax_return'),
  'itsa_obligations.status': all<HmrcItsaObligationInfo['status']>()('open', 'fulfilled'),
  'itsa_obligations.type_of_business': all<HmrcItsaBusinessType>()('self_employment', 'uk_property', 'foreign_property', 'property_unspecified'),
  'licence_keys.kind': all<LicenceKeyRecord['kind']>()('term', 'clock_reset'),
  'notifications.audience': all<NotificationAudience>()('everyone', 'managers', 'partners'),
  'notifications.done_reason': all<NotificationDoneReason>()('dealt_with', 'dismissed', 'expired'),
  'notifications.severity': all<NotificationSeverity>()('info', 'success', 'warning', 'danger'),
  'onboarding_marks.status': all<MarkGapInput['status']>()('provided', 'waived'),
  'practice_identifiers.note_verdict': all<Exclude<ReferenceVerdict, 'valid'>>()('invalid', 'unusual'),
  'recovery_sheets.method': all<NonNullable<RecoverySheetStatus['last']>['method']>()('pdf', 'print'),
  'sessions.end_reason': all<Exclude<SignInKind, SignInOutcome | 'signed_in'>>()('signed_out', 'idle', 'window_closed', 'expired', 'access_removed', 'app_restarted'),
  'sign_in_events.outcome': all<SignInOutcome>()('success', 'wrong_password', 'unknown_user', 'locked', 'access_off'),
  'vat_obligations.status': all<HmrcVatObligationStatus>()('open', 'fulfilled'),
  'vat_returns.state': all<HmrcVatReturnState>()('sending', 'accepted', 'refused', 'unknown'),
}

const HMRC_INTERNAL = 'main process only: the HMRC sync and API code read and write it, and no shared type names its values'

/** Columns with no shared type, each with the reason. Only shrinks. */
const MAIN_ONLY: Record<string, string> = {
  'hmrc_api_log.connection_method': 'fraud-prevention header value the HMRC client stamps; never shown or typed outside src/main',
  'hmrc_payment_journeys.reference_kind': HMRC_INTERNAL,
  'hmrc_snapshots.state': HMRC_INTERNAL,
  'hmrc_sync_runs.outcome': "HMRC sync run outcome; the shared run summary's union differs on purpose (it reports 'refused' and never 'running')",
  'hmrc_sync_runs.stop_reason': HMRC_INTERNAL,
  'hmrc_sync_runs.trigger_kind': HMRC_INTERNAL,
  'import_changes.action': 'import undo journal; written and read only by src/main/import',
  'itsa_businesses.latency_indicator_1': HMRC_INTERNAL,
  'itsa_businesses.latency_indicator_2': HMRC_INTERNAL,
  'itsa_calculations.calculation_type': HMRC_INTERNAL,
  'itsa_calculations.requested_by': HMRC_INTERNAL,
  'sa_account_snapshots.part': HMRC_INTERNAL,
}

/** Every string IN-list in the migrated schema, by `table.column`, widest first. */
function checkLists(): Map<string, string[][]> {
  const db = openMemoryDatabase()
  try {
    migrate(db, MIGRATIONS)
    const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL ORDER BY name").all() as Array<{ name: string; sql: string }>
    const out = new Map<string, string[][]>()
    for (const t of tables) {
      for (const m of t.sql.matchAll(/\b(\w+)\s+IN\s*\(\s*('[^']*'(?:\s*,\s*'[^']*')*)\s*\)/g)) {
        const key = `${t.name}.${m[1]}`
        const values = [...m[2].matchAll(/'([^']*)'/g)].map((v) => v[1])
        out.set(key, [...(out.get(key) ?? []), values])
      }
    }
    for (const lists of out.values()) lists.sort((a, b) => b.length - a.length)
    return out
  } finally {
    db.close()
  }
}

const sorted = (values: readonly string[]): string[] => [...values].sort()

describe('enum CHECK lists match the shared unions', () => {
  const lists = checkLists()

  it('finds the CHECK lists', () => {
    expect(lists.size).toBeGreaterThan(100)
  })

  it('places each column in exactly one of SHARED, UNIONS and MAIN_ONLY', () => {
    const placed = [...Object.keys(SHARED), ...Object.keys(UNIONS), ...Object.keys(MAIN_ONLY)]
    expect(placed.filter((k, i) => placed.indexOf(k) !== i), 'listed twice').toEqual([])
    expect([...lists.keys()].filter((k) => !placed.includes(k)), 'CHECK lists with no counterpart: add each to SHARED, UNIONS or MAIN_ONLY').toEqual([])
    expect(placed.filter((k) => !lists.has(k)), 'entries whose CHECK list has gone').toEqual([])
  })

  for (const [key, expected] of Object.entries({ ...SHARED, ...UNIONS })) {
    it(`${key} allows exactly the shared values`, () => {
      const [widest] = lists.get(key) ?? [[]]
      expect(sorted(widest)).toEqual(sorted(expected))
    })
  }

  it('narrows a column only to values its widest list allows', () => {
    const outside: string[] = []
    for (const [key, [widest, ...narrower]] of lists) {
      for (const list of narrower) for (const v of list) if (!widest.includes(v)) outside.push(`${key}: ${v}`)
    }
    expect(outside).toEqual([])
  })
})
