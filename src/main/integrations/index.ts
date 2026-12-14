/**
 * What the integrations domain offers the other domains' main-process code.
 *
 * Companies House (./companies-house):
 *   listChanges(db, actor, query, now)        the recent changes a person may see (Activity → Today)
 *   companyStateFor(db, companyNumber)        a client company as last seen
 *   watchCounts(db)                           companies watched, not found, with red flags (status tiles)
 *   companiesHouseWatch().status()            how the watch stands; .checkNow(); .companiesChanged()
 *   changeSubjectKey(id), RED_FLAG_KIND       the notification subject and kind for a red flag
 *   CH_ACTOR                                  the system actor the check writes as
 *
 * Risk reasons (./risk-reasons):
 *   companiesHouseRiskReasons(db, clientIds)  Companies House red flags as risk reasons: codes,
 *                                             labels and routes; points are RISK_POINTS, and
 *                                             analytics' registry is the only one (app/cross-domain.ts)
 *
 * The assistant (./assistant):
 *   forecastContext(db, actor, now), clientContext(db, actor, clientId, now)
 *                                             what a briefing is given (references withheld)
 *   withholdIdentifiers(text, references)     the one redaction rule
 *   chosenModel(db)                           the model chosen in Settings
 */
export * from './companies-house'
export { companiesHouseRiskReasons } from './risk-reasons'
export { forecastContext, clientContext, FORECAST_INSTRUCTION, CLIENT_INSTRUCTION } from './assistant/context'
export { withholdIdentifiers, referencesOf, WITHHELD } from './assistant/redact'
export { chosenModel } from './assistant/settings'
