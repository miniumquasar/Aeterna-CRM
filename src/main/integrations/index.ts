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
 *   companiesHouseRiskReasons(db, clientIds)  Companies House red flags as risk reasons
 *   registerRiskReasonSource(source)          a registry every domain can add to
 *   riskReasonsFor(db, clientIds, now)        every source's reasons, merged (analytics calls this)
 *
 * The assistant (./assistant):
 *   forecastContext(db, actor, now), clientContext(db, actor, clientId, now)
 *                                             what a briefing is given (references withheld)
 *   withholdIdentifiers(text, references)     the one redaction rule
 *   chosenModel(db)                           the model chosen in Settings
 */
export * from './companies-house'
export { companiesHouseRiskReasons, registerRiskReasonSource, clearRiskReasonSources, riskReasonSources, riskReasonsFor, COMPANIES_HOUSE_RISK_SOURCE, type RiskReason, type RiskReasonSource } from './risk-reasons'
export { forecastContext, clientContext, FORECAST_INSTRUCTION, CLIENT_INSTRUCTION } from './assistant/context'
export { withholdIdentifiers, referencesOf, WITHHELD } from './assistant/redact'
export { chosenModel } from './assistant/settings'
