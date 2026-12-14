/**
 * What the Companies House side of the integrations domain offers the
 * other domains' main-process code:
 *
 *   listChanges(db, actor, { days?, clientId?, redFlagsOnly?, category?, limit? }, now)
 *       The recent changes a person may see (Activity → Today, the client file).
 *   companyStateFor(db, companyNumber)
 *       A client company as last seen by the daily check or the stream.
 *   watchCounts(db)
 *       Companies watched, not found, and with a red flag, for status tiles.
 *   companiesHouseWatch()
 *       The running watch: status(), checkNow(), companiesChanged().
 *   changeSubjectKey(id), RED_FLAG_KIND, CH_ACTOR
 *       The notification subject for a change, its kind, and the system
 *       actor the check writes as.
 *   companyNumber(value), CompaniesHouseClient
 *       The number as Companies House writes it, and the REST client.
 */
export { listChanges, companyStateFor, watchCounts, changeSubjectKey, notFoundIssueKey, RED_FLAG_KIND, CH_ACTOR, watchedCompanies } from './watch'
export { CompaniesHouseClient, CompaniesHouseError, parseProfile, personName } from './client'
export { CompaniesHouseWatch, type WatchDeps } from './service'
export { apiKey as companiesHouseApiKey, readSettings as companiesHouseSettings } from './settings'
export { companyNumber } from '@shared/domain/companies-house'

import type { CompaniesHouseWatch as Watch } from './service'

let watch: Watch | null = null

/** The one watch the app runs (set by registerIntegrationsHandlers). */
export function companiesHouseWatch(): Watch {
  if (!watch) throw new Error('The Companies House watch hasn’t been set up: registerIntegrationsHandlers() does that.')
  return watch
}

export function setCompaniesHouseWatch(next: Watch | null): void {
  watch = next
}
