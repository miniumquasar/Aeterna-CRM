/**
 * What the analytics domain offers the other domains' main-process code.
 *
 *   registerRiskReasonSource({ id, reasons(db, clientIds, now) })
 *       Adds reasons to the Risk screen's scores: integrations for Companies
 *       House red flags (codes 'ch_strike_off', 'ch_status', 'ch_accounts',
 *       'ch_confirmation'), references for authorisations ('authorisation_
 *       missing', 'authorisation_expired', 'authorisation_expiring'). Points
 *       on the RISK_POINTS scale (@shared/contracts/analytics); one reason per
 *       code per client, the higher points winning, so 'ch_status' from the
 *       daily check supersedes the client record's.
 *
 *   registerVaultStatusSource((db, actor, now) => tile | null)
 *       Lets references describe the vault on Security → Overview.
 *
 *   riskReport(db, actor, now), forecast(db, actor, query, now),
 *   practiceReport(db, actor, now), securityOverview(db, actor, now)
 *       The figures behind each screen, for anything else that wants them
 *       (Home's tiles, the assistant's briefing).
 */
export { registerRiskReasonSource, clearRiskReasonSources, riskReasonSources, registerVaultStatusSource, type RiskReasonSource, type RiskReasonFor, type VaultStatusSource } from './registry'
export { riskReport, riskCsvRows, RISK_CSV_HEADER, RISK_REASON_LABELS } from './risk'
export { forecast, readForecastQuery, monthlyShare, monthsFrom, monthIndex } from './forecast'
export { practiceReport, practiceReportHtml, exportPracticeReport, licenceLine } from './practice-report'
export { securityOverview, signInHistory, needsALook, recentAuditCheck, forgetAuditCheck } from './security'
