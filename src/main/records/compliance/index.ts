/**
 * What the compliance domain offers the other domains' main-process code.
 *
 *   openDeadlines(db, actor, { withinDays?, assignee?, includeOverdue, clientId?, kind?, now? })
 *       THE open-deadline list: current clients only, scoped to the person
 *       (staff: their own clients), soonest (most overdue) first. Home,
 *       notifications, the forecast and reports use it, so every count
 *       agrees with the Deadlines screen.
 *
 *   countOpenDeadlines(db, actor, sameOptions)   the same list's length, without reading it
 *   deadlineSummary(db, actor, now)              overdue, due today, this week, in 30 days (everyone's and the person's own)
 *
 *   regenerateDeadlines(db, clientId, { actor, now })
 *       Brings a client's deadlines in line with its services, dates and
 *       registers. It already runs on every change the clients domain
 *       announces; call it after writing clients without announcing (an
 *       import), or use regenerateAllDeadlines(db, { actor, now }).
 *
 *   deadlineSubjectKey(id)
 *       'deadline:42': the subject a deadline's notifications name, so they
 *       are marked done automatically once it is filed or not needed.
 *
 *   registerDeadlineFactSource({ id, supply(db, clientIds, today) })
 *       Supplies a fact the deadline rules use from another domain's
 *       records, read in one batch for every client worked out: integrations
 *       for Companies House's dates ('csMadeUpTo', 'chAccountsNextDue'), so
 *       compliance never reads ch_company_state itself.
 *
 *       HMRC's sync supplies `hmrc` (one feed per service) the same way:
 *       a client whose facts carry a feed is connected, and its plan passes
 *       through the breaker for every trigger (07 §27.1).
 *
 *   regenerateDeadlines(db, clientId, { actor, now, trigger?, whole? })
 *       `trigger` names what ran the rules ('sync', 'six_hourly_check',
 *       'client_change', 'import', 'feed_setting', 'environment_switch',
 *       'parser_upgrade', 'rules_bump'); `whole` applies a previewed stop,
 *       undo or accounting-period change, or a held change a partner
 *       accepted, without the breaker splitting it.
 *
 *   registerDeadlineLinkSource({ id, count(db, deadlineIds), describe(n) })
 *       Says which deadlines another domain's records link to, how many to
 *       each (by deadline id, read in one go for one client's rows), and
 *       that many in words ('a task'). A linked row counts as touched: when
 *       the rules stop giving it, it is retired (not needed, rule
 *       'retired:{old rule}', the reason naming the link), never deleted,
 *       so the link survives (07 §36.1 DC-18, §36.5). Work registers its
 *       tasks (`tasks.deadline_id`).
 *
 *   registerHeldPlanRecorder(id, (db, { clientId, trigger, held, why, steps }, now) => …)
 *       Records a plan the breaker held for a trigger other than the sync
 *       in integrations' ledger, inside the same transaction. A held step
 *       is an open data issue heldIssueKey(clientId, deadlineId); HMRC's
 *       flags are data issues under hmrcIssuePrefix(clientId).
 *
 *   registerOnboardingEvidence({ id, requirement, provided(db, clientIds) })
 *       Answers an onboarding requirement from another domain's records:
 *       the aml domain for 'aml_check', references for 'signed_64_8'.
 *
 *   registerDeadlineFiledListener(id, (db, closed, now) => …)
 *       Hears that a deadline was closed (filed, paid or not needed),
 *       whoever closed it: a person marking it, or a return HMRC accepted
 *       through its API. Called once per close from afterDeadlineClosed(),
 *       inside its transaction, with the closed row (07 §26.1, C10.10a):
 *       integrations uses it to check HMRC again after a filing (§27.5).
 *
 *   recordApiSubmission(db, actor, { clientId, kind, periodEnd, processedAt, formBundleNumber, amountPence?, deadlineId? }, now)
 *       A return HMRC accepted through its API (the VAT return flow): logged
 *       in the submission log with the form bundle number as its reference,
 *       and the deadline it files marked filed, so compliance stays the only
 *       writer of deadlines and never imports integrations (07 §26.1).
 *
 *   deadlineCoverage(db, now)
 *       Every live client's latest and next period of each kind its
 *       services and registers give, labelled HMRC, rule, import or manual,
 *       with the plan problems' reason when one is missing (07 §29.7). Reads
 *       only; it names clients, so it stays in main: integrations' HMRC
 *       report and coverage tile read it (P8.64).
 *
 *   planProblemKinds(db, clientIds, now)
 *       The planner's plan problems (deadlinePlanProblems()) for each of the
 *       given clients, read once per client: by client id, the kinds each
 *       problem keeps the rules from working out (a Corporation Tax problem
 *       names the payment as well as the return). A client with none is left
 *       out. Reads only; integrations' HMRC invariant reads it (P8.64d).
 *
 *   REQUIREMENTS, requirementLabel(key)
 *       The onboarding requirements, as data.
 */
import { deadlinePlanProblems, type DeadlineKind } from '@shared/domain/deadlines'
import type { Db } from '../../db/connection'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, deadlineFacts, loadFacts, type ClientFactsRow } from './facts'

export {
  openDeadlines,
  countOpenDeadlines,
  deadlineSummary,
  regenerateDeadlines,
  regenerateAllDeadlines,
  deadlineSubjectKey,
  hmrcIssuePrefix,
  heldIssueKey,
  registerHeldPlanRecorder,
  clearHeldPlanRecorders,
  registerDeadlineFiledListener,
  clearDeadlineFiledListeners,
  registerDeadlineLinkSource,
  clearDeadlineLinkSources,
  CREATE_HORIZON_DAYS,
  CREATE_LOOKBACK_DAYS,
  type ChangeContext,
  type ClosedDeadline,
  type DeadlineFiledListener,
  type DeadlineLinkSource,
  type DeadlineTrigger,
  type HeldDeadlinePlan,
  type HeldPlanRecorder,
  type OpenDeadlineOptions,
  type RegenerateResult
} from './deadlines'
export { registerDeadlineFactSource, clearDeadlineFactSources, type DeadlineFactSource, type SuppliedDeadlineFacts } from './facts'
export { registerOnboardingEvidence, clearOnboardingEvidence, gapsWorklist, REQUIREMENTS, requirementLabel, type OnboardingEvidence } from './onboarding'
export { recordApiSubmission, type ApiSubmission } from './hmrc'
export { deadlineCoverage, type CoverageLine, type CoverageOrigin, type CoveragePeriod, type DeadlineCoverage } from './health'

/** The planner's plan problems for each given client, by client id: the kinds each keeps the rules from working out (see the top of this file). */
export function planProblemKinds(db: Db, clientIds: readonly number[], now: Date = new Date()): Map<number, Set<DeadlineKind>> {
  const out = new Map<number, Set<DeadlineKind>>()
  if (clientIds.length === 0) return out
  const rows = db.prepare(`SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE c.id IN (SELECT value FROM json_each(?)) ORDER BY c.id`).all(JSON.stringify(clientIds)) as ClientFactsRow[]
  for (const [clientId, f] of loadFacts(db, rows, now)) {
    const kinds = new Set<DeadlineKind>()
    for (const p of deadlinePlanProblems(deadlineFacts(f))) {
      kinds.add(p.kind)
      if (p.kind === 'ct600') kinds.add('ct_payment')
    }
    if (kinds.size) out.set(clientId, kinds)
  }
  return out
}
