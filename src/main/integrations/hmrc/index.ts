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
 *                                status changes, or it is deleted
 *   feedsDeadlines(), confirmHmrcIdentity(), nameVatFilingClient(),
 *   reviewHmrcIdentities()       the setting and the identity steps (sync/facts.ts)
 *
 * Called from registerHmrcHandlers() (src/main/ipc/hmrc.ts).
 */
import { registerClientChangeListener } from '../../records/clients'
import { registerDeadlineFactSource } from '../../records/compliance'
import { hmrcFactSource, reviewHmrcIdentities, type FactOptions } from './sync/facts'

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

/** Registers HMRC's fact source and the identity review (see the header); registering again replaces both. */
export function registerHmrcDeadlineFacts(o: FactOptions = {}): void {
  registerDeadlineFactSource(hmrcFactSource(o))
  registerClientChangeListener({
    id: HMRC_IDENTITY_LISTENER_ID,
    onChange: (db, change, ctx) => {
      if (change.kind === 'created' || change.kind === 'status' || (change.kind === 'updated' && change.fields.includes('vatNumber'))) reviewHmrcIdentities(db, ctx.now)
      else if (change.kind === 'deleting') reviewHmrcIdentities(db, ctx.now, { without: change.clientId })
    }
  })
}
