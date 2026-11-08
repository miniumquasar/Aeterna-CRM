/**
 * IPC handlers for the analytics domain: Risk, Forecast, Reports and the
 * Security overview. The figures live in src/main/records/analytics/ and
 * come from the domains that own each record (deadlines, money, AML,
 * onboarding gaps, backups, the licence, the audit log), so every screen
 * here agrees with the screen it links to. Exports (the risk list as CSV,
 * the practice report as a PDF) stay open while the app is read-only and
 * are recorded in the audit log.
 *
 * Forecast, Reports and Security are for managers and partners, as their
 * routes are (OD-3 (a), GAP-05): the forecast, the practice report and its
 * PDF, the Security overview and the sign-in history refuse a member of
 * staff here. Risk is open to staff, scoped to their own clients.
 */
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { firmName } from '../auth'
import { backupPlatform } from '../backup/platform'
import { licensedFileName } from '../licence/gate'
import { csvLine, CSV_BOM } from '../records/aml'
import { exportPracticeReport, forecast, practiceReport, riskCsvRows, riskReport, RISK_CSV_HEADER, securityOverview, signInHistory } from '../records/analytics'
import { writeFileAtomic } from '../system/atomic-write'
import { handle } from './registry'

export function registerAnalyticsHandlers(): void {
  handle('risk.report', (_req, ctx) => riskReport(ctx.db, ctx.requireActor(), ctx.now()))
  handle('risk.exportCsv', async (_req, ctx) => {
    const actor = ctx.requireActor()
    const now = ctx.now()
    const report = riskReport(ctx.db, actor, now)
    const path = await backupPlatform().chooseSavePath({
      title: 'Save the risk list as CSV',
      defaultPath: licensedFileName('Risk', 'csv', firmName(ctx.db), now),
      filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }]
    })
    if (!path) return { saved: false, path: null, clients: 0 }
    const target = path.toLowerCase().endsWith('.csv') ? path : `${path}.csv`
    const lines = [csvLine([...RISK_CSV_HEADER]), ...riskCsvRows(report.rows).map((r) => csvLine(r))]
    writeFileAtomic(target, `${CSV_BOM}${lines.join('\r\n')}\r\n`, { mode: 0o600 })
    recordChange(ctx.db, actor, { action: 'risk.exportCsv', entity: 'risk_report', summary: `Saved the risk list (${report.rows.length === 1 ? '1 client' : `${report.rows.length.toLocaleString('en-GB')} clients`}) as CSV`, after: { path: target, clients: report.rows.length } }, now)
    return { saved: true, path: target, clients: report.rows.length }
  })
  handle('forecast.get', (req, ctx) => forecast(ctx.db, requireRole(ctx.actor, 'manager', 'see the Forecast'), req, ctx.now()))
  handle('reports.practice', (_req, ctx) => practiceReport(ctx.db, requireRole(ctx.actor, 'manager', 'see the practice report'), ctx.now()))
  handle('reports.exportPdf', (_req, ctx) => exportPracticeReport(ctx.db, requireRole(ctx.actor, 'manager', 'save the practice report as a PDF'), backupPlatform(), ctx.now()))
  handle('security.overview', (_req, ctx) => securityOverview(ctx.db, requireRole(ctx.actor, 'manager', 'see the Security overview'), ctx.now()))
  handle('security.signIns', (req, ctx) => signInHistory(ctx.db, requireRole(ctx.actor, 'manager', 'see the sign-in history'), req, ctx.now()))
}
