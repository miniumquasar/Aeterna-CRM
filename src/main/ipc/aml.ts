/**
 * IPC handlers for the aml domain: AML checks, the data issue register and
 * the audit log. The rules live in src/main/records/aml/; every handler
 * names the person signed in, and every write is audited there in the same
 * transaction.
 *
 * Registering also: tells compliance that a verified AML check answers the
 * 'aml_check' onboarding requirement; tells clients that AML checks are
 * records the practice must keep (so a client with checks can't be
 * deleted); tells auth which checks name a person (so they can't be
 * removed while they do); and starts the daily reminder that raises a
 * notification for each AML review overdue or due within 30 days.
 *
 * An ID document number is shown only to a manager or a partner who has
 * entered their password in the last few minutes (OD-7); the refusal for
 * want of it is forbidden with field 'reauth', which the screen answers by
 * asking for the password and trying once more.
 */
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import { requireRole } from '../access/policy'
import { registerPersonLinkCheck, requireRecentReauth } from '../auth'
import { backupPlatform } from '../backup/platform'
import { intervalJob, registerJob } from '../jobs'
import { registerClientDeleteCheck } from '../records/clients'
import { registerOnboardingEvidence } from '../records/compliance'
import { amlSummary, cddProvided, clientAml, countChecks, countChecksBy, deleteCheck, getCheck, listAml, revealIdNumber, reviewNotices, saveCheck } from '../records/aml/checks'
import { auditPage, checkAuditChain, exportAuditCsv } from '../records/aml/audit-log'
import { applyValue, getIssue, issueSummary, listIssues, setIssueNote, setIssueStatus } from '../records/aml/issues'
import { record, requiredId } from './input'
import { handle } from './registry'

const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const idOf = (req: unknown, label: string): number => requiredId(record(req).id, 'id', label)
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** The reminder: reviews falling due are looked for two minutes after start, then every twelve hours. */
export const REVIEW_CHECK = { name: 'aml.reviews', firstRunAfterMs: 120_000, everyMs: 12 * 60 * 60_000 } as const

export function registerAmlHandlers(): void {
  registerOnboardingEvidence({ id: 'aml.cdd', requirement: 'aml_check', provided: cddProvided })
  registerClientDeleteCheck({
    id: 'aml.checks',
    count: countChecks,
    describe: (n) => many(n, 'AML check', 'AML checks'),
    tables: ['aml_checks']
  })
  registerPersonLinkCheck({
    id: 'aml.checkedBy',
    count: countChecksBy,
    describe: (n) => many(n, 'AML check they carried out', 'AML checks they carried out')
  })
  registerJob(
    intervalJob(REVIEW_CHECK.name, REVIEW_CHECK, (ctx) => {
      const n = reviewNotices(ctx.db, ctx.now())
      if (n) ctx.log.info(`AML reviews falling due: ${n} client${n === 1 ? '' : 's'} noted.`)
    })
  )

  // ── AML checks ────────────────────────────────────────────────────────────
  handle('aml.list', (req, ctx) => listAml(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('aml.summary', (_req, ctx) => amlSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('aml.forClient', (req, ctx) => clientAml(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
  handle('aml.get', (req, ctx) => getCheck(ctx.db, ctx.requireActor(), idOf(req, 'The AML check'), ctx.now()))
  handle('aml.save', (req, ctx) => saveCheck(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('aml.delete', (req, ctx) => deleteCheck(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('aml.reveal', (req, ctx) => {
    const actor = ctx.requireActor()
    requireRole(actor, 'manager', 'see an ID document number')
    requireRecentReauth(ctx, REAUTH_ACTIONS.idNumber)
    return revealIdNumber(ctx.db, actor, req, ctx.now())
  })

  // ── Data issues ───────────────────────────────────────────────────────────
  handle('issues.list', (req, ctx) => listIssues(ctx.db, ctx.requireActor(), req))
  handle('issues.summary', (_req, ctx) => issueSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('issues.get', (req, ctx) => getIssue(ctx.db, ctx.requireActor(), idOf(req, 'The issue')))
  handle('issues.setStatus', (req, ctx) => setIssueStatus(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('issues.setNote', (req, ctx) => setIssueNote(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('issues.applyValue', (req, ctx) => applyValue(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── The audit log ─────────────────────────────────────────────────────────
  handle('audit.list', (req, ctx) => auditPage(ctx.db, ctx.requireActor(), req))
  handle('audit.check', (_req, ctx) => checkAuditChain(ctx.db, ctx.requireActor(), ctx.now()))
  handle('audit.exportCsv', (req, ctx) => exportAuditCsv(ctx.db, ctx.requireActor(), req, backupPlatform(), ctx.now()))
}
