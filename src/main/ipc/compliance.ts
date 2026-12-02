/**
 * IPC handlers for the compliance domain: deadlines, the deadline health
 * check, the HMRC submissions log and onboarding gaps. The rules live in
 * src/main/records/compliance/; every handler names the person signed in,
 * and every write is audited there in the same transaction. The health
 * check is read-only, for managers and partners; the sweep of old open
 * imported periods is for partners.
 *
 * Registering also: listens to every change to a client (deadlines are
 * worked out again, open ones follow a reassigned client, onboarding marks
 * are tidied); tells auth which records name a person (deadlines given to
 * them or closed by them, HMRC submissions they made), so that person can't
 * be removed while they do; tells clients that HMRC submissions are records
 * the practice must keep; and starts the background check that adds each
 * client's next deadlines as they come within a year. Each run of that
 * check writes when it finished (`compliance.deadlineCheck.lastRunAt`,
 * C6.18d), whether or not anything changed, and the health check is told
 * when the job started running, so it can say the check is late (07 §29.2).
 *
 * Deadlines added or changed by hand (07 §36.6; who may, OD-53 and §30.7)
 * go through the manual service in src/main/records/compliance/manual.ts:
 * `deadlines.add` (staff for their own clients, managers and partners for
 * all), `deadlines.edit` (a manual row; a generated or imported row's due
 * date by managers and partners), `deadlines.revertToRules` (managers and
 * partners) and `deadlines.remove` (an open manual row, by the person who
 * added it or a manager). All four are client-scoped writes, refused while
 * the database is read-only.
 *
 * Stopping a client's deadlines from a date (07 §36.5; managers and
 * partners, OD-53 and §30.7) goes through the stop service in
 * src/main/records/compliance/stop.ts: `deadlines.previewStop` (the stop
 * run and rolled back, so a read that writes nothing), `deadlines.stop` and
 * `deadlines.undoStop`. All three are client-scoped; the two writes are
 * refused while the database is read-only.
 *
 * Changing a client's accounting period (07 §36.7; who may, OD-53 and
 * §30.7) goes through the period service in
 * src/main/records/compliance/periods.ts: `accountingPeriods.list` (everyone
 * who may see the client), `accountingPeriods.preview` (the save run and
 * rolled back, so a read that writes nothing), `accountingPeriods.save` and
 * `accountingPeriods.remove`, the last three for managers and partners, and
 * a period over 18 months or a second extension within 5 years for a
 * partner recording the exception. All four are client-scoped; the two
 * writes are refused while the database is read-only.
 */
import { registerPersonLinkCheck } from '../auth'
import type { Db } from '../db/connection'
import { setSetting } from '../db/settings'
import { SYSTEM_ACTOR } from '../access/audit'
import { requireRole } from '../access/policy'
import { intervalJob, registerJob, type Job } from '../jobs'
import { registerClientDeleteCheck } from '../records/clients'
import {
  assignDeadlines,
  clientDeadlines,
  deadlineSummary,
  getDeadline,
  listDeadlines,
  markFiled,
  markNotNeeded,
  recheckDeadlines,
  regenerateAllDeadlines,
  reopenDeadline,
  setHistoric
} from '../records/compliance/deadlines'
import { DEADLINE_CHECK_LAST_RUN, deadlineHealth } from '../records/compliance/health'
import { addDeadline, editDeadline, removeDeadline, revertToRules } from '../records/compliance/manual'
import { deleteSubmission, getSubmission, listSubmissions, saveSubmission } from '../records/compliance/hmrc'
import { listenToClients } from '../records/compliance/listeners'
import { clientGaps, gapsWorklist, markGap, recheckGaps, unmarkGap } from '../records/compliance/onboarding'
import { listPeriods, previewPeriod, removePeriod, savePeriod } from '../records/compliance/periods'
import { previewStop, stop, undoStop } from '../records/compliance/stop'
import { sweepDeadlines } from '../records/compliance/sweep'
import { record, requiredId } from './input'
import { handle } from './registry'

const count = (db: Db, sql: string, id: number): number => (db.prepare(sql).get(id) as { n: number }).n
const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const idOf = (req: unknown, label: string): number => requiredId(record(req).id, 'id', label)
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** The background check: each client's deadlines worked out again a minute after start, then every six hours. */
export const DEADLINE_CHECK = { name: 'compliance.deadlines', firstRunAfterMs: 60_000, everyMs: 6 * 60 * 60_000 } as const

/** When the background check started running (the database open), or null while it isn't: the health check judges lateness only while it runs. */
let checkRunningSince: Date | null = null

/** The background check, remembering when it started and forgetting when it stops; each run writes when it finished. */
function deadlineCheckJob(): Job {
  const job = intervalJob(DEADLINE_CHECK.name, DEADLINE_CHECK, (ctx) => {
    const r = regenerateAllDeadlines(ctx.db, { actor: { ...SYSTEM_ACTOR, name: 'Deadline check' }, now: ctx.now() })
    if (r.added || r.removed || r.updated) ctx.log.info(`Deadlines for ${r.clients} clients: ${r.added} added, ${r.removed} removed, ${r.updated} changed.`)
    setSetting(ctx.db, DEADLINE_CHECK_LAST_RUN.group, DEADLINE_CHECK_LAST_RUN.key, ctx.now().toISOString())
  })
  return {
    name: job.name,
    start(ctx) {
      const started = ctx.now()
      checkRunningSince = started
      const stop = job.start(ctx)
      return () => {
        stop?.()
        if (checkRunningSince === started) checkRunningSince = null
      }
    }
  }
}

export function registerComplianceHandlers(): void {
  listenToClients()

  registerPersonLinkCheck({
    id: 'compliance.deadlines',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM deadlines WHERE assignee_id = ?', userId),
    describe: (n) => many(n, 'deadline given to them', 'deadlines given to them')
  })
  registerPersonLinkCheck({
    id: 'compliance.deadlinesClosed',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM deadlines WHERE done_by = ?', userId),
    describe: (n) => many(n, 'deadline they marked filed or not needed', 'deadlines they marked filed or not needed')
  })
  registerPersonLinkCheck({
    id: 'compliance.hmrcSubmissions',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM hmrc_submission_log WHERE submitted_by = ?', userId),
    describe: (n) => many(n, 'HMRC submission they made', 'HMRC submissions they made')
  })
  registerClientDeleteCheck({
    id: 'compliance.hmrcSubmissions',
    count: (db, clientId) => count(db, 'SELECT count(*) AS n FROM hmrc_submission_log WHERE client_id = ?', clientId),
    describe: (n) => many(n, 'HMRC submission', 'HMRC submissions'),
    tables: ['hmrc_submission_log']
  })

  checkRunningSince = null
  registerJob(deadlineCheckJob())

  // ── Deadlines ─────────────────────────────────────────────────────────────
  handle('deadlines.list', (req, ctx) => listDeadlines(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.summary', (_req, ctx) => deadlineSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('deadlines.forClient', (req, ctx) => clientDeadlines(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
  handle('deadlines.get', (req, ctx) => getDeadline(ctx.db, ctx.requireActor(), idOf(req, 'The deadline'), ctx.now()))
  handle('deadlines.markFiled', (req, ctx) => markFiled(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.markNotNeeded', (req, ctx) => markNotNeeded(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.reopen', (req, ctx) => reopenDeadline(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.setHistoric', (req, ctx) => setHistoric(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.assign', (req, ctx) => assignDeadlines(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.recheck', (req, ctx) => recheckDeadlines(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.health', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'run the deadline health check')
    return deadlineHealth(ctx.db, ctx.now(), { checkRunningSince })
  })
  handle('deadlines.sweep', (req, ctx) => sweepDeadlines(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.add', (req, ctx) => addDeadline(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.edit', (req, ctx) => editDeadline(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.revertToRules', (req, ctx) => revertToRules(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.remove', (req, ctx) => removeDeadline(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.previewStop', (req, ctx) => previewStop(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.stop', (req, ctx) => stop(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('deadlines.undoStop', (req, ctx) => undoStop(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Accounting periods ────────────────────────────────────────────────────
  handle('accountingPeriods.list', (req, ctx) => listPeriods(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('accountingPeriods.preview', (req, ctx) => previewPeriod(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('accountingPeriods.save', (req, ctx) => savePeriod(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('accountingPeriods.remove', (req, ctx) => removePeriod(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── HMRC submissions ──────────────────────────────────────────────────────
  handle('hmrc.list', (req, ctx) => listSubmissions(ctx.db, ctx.requireActor(), req))
  handle('hmrc.get', (req, ctx) => getSubmission(ctx.db, ctx.requireActor(), idOf(req, 'The submission')))
  handle('hmrc.save', (req, ctx) => saveSubmission(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('hmrc.delete', (req, ctx) => deleteSubmission(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Onboarding gaps ───────────────────────────────────────────────────────
  handle('onboarding.gaps', (_req, ctx) => gapsWorklist(ctx.db, ctx.requireActor()))
  handle('onboarding.forClient', (req, ctx) => clientGaps(ctx.db, ctx.requireActor(), clientIdOf(req)))
  handle('onboarding.mark', (req, ctx) => markGap(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('onboarding.unmark', (req, ctx) => unmarkGap(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('onboarding.recheck', (_req, ctx) => recheckGaps(ctx.db, ctx.requireActor(), ctx.now()))
}
