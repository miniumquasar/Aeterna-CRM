/**
 * The HMRC integration as the rest of the main process sees it (07 §26.1,
 * §27.1; C10.9, P8.59).
 *
 *   HMRC_ACTOR                   who the sync's changes are made by, in the
 *                                audit log and on deadlines ('HMRC')
 *   registerHmrcDeadlineFacts()  registers HMRC's obligations with compliance
 *                                as a deadline fact source
 *                                (registerDeadlineFactSource, 'integrations.hmrc'),
 *                                so compliance stays the only writer of
 *                                deadlines and never reads integrations'
 *                                tables; and a client-change listener that
 *                                reviews the identity issues (a VRN on more
 *                                than one live client, a changed VAT number)
 *                                when a client is added, its VAT number or
 *                                status changes, or it is deleted, and
 *                                re-plans at once the other clients whose
 *                                shared or group state that moved (P8.59g);
 *                                and a
 *                                held-plan recorder
 *                                (registerHeldPlanRecorder,
 *                                'integrations.hmrcHeldPlans', P8.61c) that
 *                                writes a plan the breaker held for a trigger
 *                                other than the sync to the ledger
 *                                (recordHeldPlan) and tells partners
 *                                (notifyHeldPlan)
 *   feedsDeadlines(), confirmHmrcIdentity(), nameVatFilingClient(),
 *   reviewHmrcIdentities()       the setting and the identity steps (sync/facts.ts)
 *
 * Called from registerHmrcHandlers() (src/main/ipc/hmrc.ts).
 */
import { log, type Logger } from '../../app/logger'
import { registerClientChangeListener } from '../../records/clients'
import { regenerateDeadlines, registerDeadlineFactSource, registerHeldPlanRecorder } from '../../records/compliance'
import { notifyHeldPlan } from './notices'
import { currentEnvironment } from './settings'
import { hmrcFactSource, reviewHmrcIdentities, type FactOptions } from './sync/facts'
import { recordHeldPlan } from './sync/ledger'

export { HMRC_ACTOR } from './sync/service'
export {
  FACT_KEYS,
  FEED_MODES,
  HMRC_FACT_SOURCE,
  HMRC_FACT_SOURCE_ID,
  changedIssueKey,
  confirmHmrcIdentity,
  feedsDeadlines,
  groupIssueKey,
  hmrcDeadlineFacts,
  nameVatFilingClient,
  reviewHmrcIdentities,
  sharedIssueKey,
  vatFingerprint,
  type FeedMode
} from './sync/facts'

export const HMRC_IDENTITY_LISTENER_ID = 'integrations.hmrcIdentity'
export const HMRC_HELD_PLANS_RECORDER_ID = 'integrations.hmrcHeldPlans'

/** What the start-up registration takes: the facts' options, and what a held plan's ledger row records. */
export interface HmrcDeadlineFactsOptions extends FactOptions {
  /** This PC's name, read at each held plan (thisComputer().pc in the app). */
  pcName?: () => string
  /** The app's version, read at each held plan (runtimeInfo().version in the app). */
  appVersion?: () => string
  /** Where a notice that couldn't be sent is logged; the app's log unless the caller says. */
  log?: Pick<Logger, 'warn'>
}

/** Registers HMRC's fact source, the identity review and the held-plan recorder (see the header); registering again replaces all three. */
export function registerHmrcDeadlineFacts(o: HmrcDeadlineFactsOptions = {}): void {
  registerDeadlineFactSource(hmrcFactSource(o))
  // Called inside compliance's transaction: the ledger row is part of the plan; the notice is not, so its failure is undone alone and logged.
  registerHeldPlanRecorder(HMRC_HELD_PLANS_RECORDER_ID, (db, plan, now) => {
    const runId = recordHeldPlan(db, { environment: currentEnvironment(db), plan, pcName: o.pcName?.() ?? 'this PC', appVersion: o.appVersion?.() ?? '0.0.0' }, now)
    try {
      db.transaction(() => notifyHeldPlan(db, runId, now))()
    } catch (err) {
      ;(o.log ?? log()).warn('The notice of deadline changes held for a partner couldn’t be sent; the held changes are still on the client’s deadlines.', err)
    }
  })
  registerClientChangeListener({
    id: HMRC_IDENTITY_LISTENER_ID,
    onChange: (db, change, ctx) => {
      let review: ReturnType<typeof reviewHmrcIdentities> | null = null
      if (change.kind === 'created' || change.kind === 'status' || (change.kind === 'updated' && change.fields.includes('vatNumber'))) review = reviewHmrcIdentities(db, ctx.now)
      else if (change.kind === 'deleting') review = reviewHmrcIdentities(db, ctx.now, { without: change.clientId })
      // The clients whose shared or group state moved are re-planned in the same change, not at the next six-hourly check (P8.59g); the changed client itself is compliance's own listener's.
      for (const id of review?.replan ?? []) if (id !== change.clientId) regenerateDeadlines(db, id, { actor: ctx.actor, now: ctx.now, trigger: 'client_change' })
    }
  })
}
