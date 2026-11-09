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
 *   registerOnboardingEvidence({ id, requirement, provided(db, clientIds) })
 *       Answers an onboarding requirement from another domain's records:
 *       the aml domain for 'aml_check', references for 'signed_64_8'.
 *
 *   recordApiSubmission(db, actor, { clientId, kind, periodEnd, processedAt, formBundleNumber, amountPence?, deadlineId? }, now)
 *       A return HMRC accepted through its API (the VAT return flow): logged
 *       in the submission log with the form bundle number as its reference,
 *       and the deadline it files marked filed, so compliance stays the only
 *       writer of deadlines and never imports integrations (07 §26.1).
 *
 *   REQUIREMENTS, requirementLabel(key)
 *       The onboarding requirements, as data.
 */
export {
  openDeadlines,
  countOpenDeadlines,
  deadlineSummary,
  regenerateDeadlines,
  regenerateAllDeadlines,
  deadlineSubjectKey,
  CREATE_HORIZON_DAYS,
  CREATE_LOOKBACK_DAYS,
  type OpenDeadlineOptions,
  type RegenerateResult
} from './deadlines'
export { registerDeadlineFactSource, clearDeadlineFactSources, type DeadlineFactSource, type SuppliedDeadlineFacts } from './facts'
export { registerOnboardingEvidence, clearOnboardingEvidence, gapsWorklist, REQUIREMENTS, requirementLabel, type OnboardingEvidence } from './onboarding'
export { recordApiSubmission, type ApiSubmission } from './hmrc'
