/**
 * The practice report: the figures on the Reports screen, and the same
 * figures as a PDF. Real records only — clients, deadlines, money owed, open
 * work, AML, data issues and onboarding gaps — for the person's own clients
 * when they are staff, the whole practice otherwise. Every figure comes from
 * the domain that owns it, so the report agrees with Home, Deadlines, Billing
 * and the HMRC and AML screens.
 *
 * The PDF names the firm the licence is issued to on every page, so a report
 * always shows whose licence produced it.
 */
import type { PracticeReport, ReportCount, ReportExportResult } from '@shared/contracts/analytics'
import type { ClientType } from '@shared/contracts/clients'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, liveClientsSql, noLongerClientSql, type ClientStatus } from '@shared/domain/client-status'
import { formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { AGED_BUCKETS, AGED_BUCKET_LABELS, formatPence } from '@shared/domain/money'
import type { Actor } from '@shared/domain/roles'
import { PRODUCT_NAME } from '@shared/product'
import { recordChange } from '../../access/audit'
import { clientScopeSql, seesAllClients } from '../../access/policy'
import { firmName } from '../../auth'
import type { BackupPlatform } from '../../backup/platform'
import type { Db } from '../../db/connection'
import { licenceHolder, licensedFileName } from '../../licence/gate'
import { writeFileAtomic } from '../../system/atomic-write'
import { amlSummary, issueSummary } from '../aml'
import { openDeadlines } from '../compliance'
import { gapsWorklist } from '../compliance/onboarding'
import { allClientReceivables, receivablesSummary, taskSummary, unbilledWip } from '../work'

const CLIENT_TYPE_ORDER: readonly ClientType[] = ['company', 'llp', 'partnership', 'sole_trader', 'individual', 'trust', 'charity']

export function practiceReport(db: Db, actor: Actor, now: Date = new Date()): PracticeReport {
  const today = todayInLondon(now)
  const scope = clientScopeSql(actor, 'c')
  const own = !seesAllClients(actor)

  const clients = db.prepare(`SELECT c.status, c.type, (${liveClientsSql('c')}) AS live FROM clients c WHERE ${scope.sql}`).all(...scope.params) as Array<{ status: ClientStatus; type: ClientType; live: 0 | 1 }>
  const live = clients.filter((c) => c.live === 1)
  const noLonger = (db.prepare(`SELECT count(*) AS n FROM clients c WHERE ${noLongerClientSql('c')} AND ${scope.sql}`).get(...scope.params) as { n: number }).n
  const tally = <K extends string>(keys: readonly K[], labels: Record<K, string>, of: (c: (typeof clients)[number]) => K): ReportCount[] => {
    const counts = new Map<K, number>()
    for (const c of clients) counts.set(of(c), (counts.get(of(c)) ?? 0) + 1)
    return keys.filter((k) => counts.has(k)).map((k) => ({ key: k, label: labels[k], count: counts.get(k) ?? 0 }))
  }

  // The one open-deadline list Home, Deadlines and Forecast read.
  const byKind = new Map<DeadlineKind, { overdue: number; within30: number; within90: number }>()
  let overdue = 0
  let within30 = 0
  let within90 = 0
  for (const d of openDeadlines(db, actor, { includeOverdue: true, withinDays: 90, now })) {
    const k = byKind.get(d.kind) ?? { overdue: 0, within30: 0, within90: 0 }
    if (d.daysLeft < 0) {
      k.overdue += 1
      overdue += 1
    } else {
      k.within90 += 1
      within90 += 1
      if (d.daysLeft <= 30) {
        k.within30 += 1
        within30 += 1
      }
    }
    byKind.set(d.kind, k)
  }

  const money = receivablesSummary(db, actor, now)
  const balances = allClientReceivables(db, actor, now)
  const tasks = taskSummary(db, actor, now)
  const wip = unbilledWip(db, actor)
  const aml = amlSummary(db, actor, now)
  const issues = issueSummary(db, actor, now)
  const gaps = gapsWorklist(db, actor)

  const licensedTo = licenceHolder()
  return {
    today,
    scope: own ? 'own' : 'practice',
    practice: firmName(db) ?? licensedTo ?? 'Your practice',
    licensedTo,
    preparedFor: actor.name,
    clients: {
      live: live.length,
      noLonger,
      byStatus: tally(CLIENT_STATUSES, CLIENT_STATUS_LABELS, (c) => c.status),
      byType: tally(CLIENT_TYPE_ORDER, CLIENT_TYPE_LABELS, (c) => c.type)
    },
    deadlines: {
      overdue,
      within30,
      within90,
      byKind: [...byKind.entries()].map(([kind, v]) => ({ kind, label: DEADLINE_KIND_INFO[kind].label, ...v })).sort((a, b) => b.overdue + b.within90 - (a.overdue + a.within90) || a.label.localeCompare(b.label, 'en-GB'))
    },
    money: {
      invoicedPence: money.invoicedPence,
      receivedPence: money.receivedPence,
      owedPence: money.owedPence,
      overduePence: money.overduePence,
      creditPence: money.creditPence,
      unbilledWipPence: money.unbilledWipPence,
      aged: AGED_BUCKETS.map((b) => ({ key: b, label: AGED_BUCKET_LABELS[b], pence: money.aged[b] })),
      clientsOwing: money.clientsOwing,
      topOwing: balances
        .filter((a) => a.owedPence > 0)
        .slice(0, 10)
        .map((a) => ({ client: { id: a.client.id, code: a.client.code, name: a.client.name, type: 'company' as ClientType }, owedPence: a.owedPence, overduePence: a.overduePence }))
    },
    work: { openTasks: tasks.open, overdueTasks: tasks.overdue, unbilledEntries: wip.unbilledEntries },
    compliance: {
      amlNoCheck: aml.noCheck,
      amlReviewOverdue: aml.overdue,
      amlHighRisk: aml.highRisk,
      openIssues: issues.open + issues.inProgress,
      issuesNeedFixing: issues.needFixing,
      onboardingGaps: gaps.totals.gaps,
      clientsWithGaps: gaps.totals.clientsWithGaps
    }
  }
}

// ── The printable page ───────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string)
const longDate = (iso: CivilDate): string => formatCivilDate(iso, 'long')
const n = (v: number): string => v.toLocaleString('en-GB')
const money = (pence: number): string => esc(formatPence(pence))

/** "Licensed to Firm Ltd", or what a trial copy says. Goes on every page of every report. */
export const licenceLine = (licensedTo: string | null): string => (licensedTo ? `Licensed to ${licensedTo}` : 'Free trial copy — not yet licensed')

/**
 * The bottom margin's page number, inside the @page rule, on a Mac only (P9.74q, M-113); nothing anywhere else. It
 * sits at the margin's foot, as the licence line beside it does (P9.74zc).
 */
const pageNumbers = (platform: NodeJS.Platform): string =>
  platform === 'darwin'
    ? ` @bottom-center { content: 'Page ' counter(page) ' of ' counter(pages); vertical-align: bottom; padding-bottom: 3mm; white-space: nowrap; font: 7.5pt "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif; color: #5b6573; }`
    : ''

/** Text as a CSS string inside the page's <style>: quotes and backslashes escaped, line breaks as spaces, and `<` as `\3c ` so nothing ends the style sheet. */
const cssString = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&').replace(/[\n\r\f]/g, ' ').replace(/</g, '\\3c ')}"`

/**
 * The footer's two halves in the page's own bottom margin boxes, on a Mac only (P9.74zc, pass 359's review 3). The
 * fixed footer (`footer { position: fixed; bottom: -12mm }`) is not drawn in page 1's bottom margin by printToPDF:
 * it lands at the top of later pages, over the tables. A margin box is drawn on every page, so the licence line is
 * at the foot of each; the fixed footer is then hidden. Off a Mac the report is as it was.
 */
const footerBoxes = (platform: NodeJS.Platform, left: string, right: string): string => {
  if (platform !== 'darwin') return ''
  const box = `vertical-align: bottom; padding-bottom: 3mm; font: 7.5pt "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif; color: #5b6573;`
  return ` @bottom-left { content: ${cssString(left)}; text-align: left; ${box} } @bottom-right { content: ${cssString(right)}; text-align: right; ${box} }`
}

/** The practice report as an A4 page; printed from a Mac (platform 'darwin') its pages are numbered and carry the licence line in their bottom margin. */
export function practiceReportHtml(r: PracticeReport, platform: NodeJS.Platform = process.platform): string {
  const rows = (cells: string[][]): string => cells.map((c) => `<tr>${c.map((x, i) => `<td${i ? ' class="num"' : ''}>${x}</td>`).join('')}</tr>`).join('')
  const none = (cols: number, text: string): string => `<tr><td colspan="${cols}" class="none">${text}</td></tr>`
  const deadlineRows = r.deadlines.byKind.length ? rows(r.deadlines.byKind.map((d) => [esc(d.label), n(d.overdue), n(d.within30), n(d.within90)])) : none(4, 'No deadlines overdue or due in the next 90 days.')
  const owing = r.money.topOwing.length ? rows(r.money.topOwing.map((o) => [`${esc(o.client.name)} <span class="ref">${esc(o.client.code)}</span>`, money(o.owedPence), money(o.overduePence)])) : none(3, 'No client owes anything.')
  const statusRows = r.clients.byStatus.length ? rows(r.clients.byStatus.map((s) => [esc(s.label), n(s.count)])) : none(2, 'No clients yet.')
  const typeRows = r.clients.byType.length ? rows(r.clients.byType.map((s) => [esc(s.label), n(s.count)])) : none(2, 'No clients yet.')
  const licence = esc(licenceLine(r.licensedTo))
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.practice)} — practice report</title>
<style>
  @page { size: A4; margin: 16mm 16mm 20mm;${pageNumbers(platform)}${footerBoxes(platform, `${PRODUCT_NAME} · ${licenceLine(r.licensedTo)} · ${longDate(r.today)}`, `${r.practice} — practice report`)} }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body { font: 10.5pt/1.45 "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif; color: #1c2430; }
  header { border-bottom: 2px solid #6a0f29; padding-bottom: 10px; margin-bottom: 18px; }
  h1 { font-size: 19pt; font-weight: 600; margin: 0; }
  .sub { color: #5b6573; margin-top: 4px; }
  .licence { color: #6a0f29; font-weight: 600; margin-top: 2px; }
  h2 { font-size: 12pt; margin: 22px 0 8px; color: #6a0f29; break-after: avoid; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .card { border: 1px solid #d5dbe3; border-radius: 6px; padding: 8px 10px; break-inside: avoid; }
  .card b { display: block; font-size: 15pt; font-weight: 600; }
  .card span { color: #5b6573; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; break-inside: auto; }
  th { text-align: left; font-weight: 600; font-size: 9pt; color: #5b6573; border-bottom: 1px solid #c5ccd6; padding: 4px 6px; }
  td { border-bottom: 1px solid #e6eaef; padding: 4px 6px; }
  tr { break-inside: avoid; }
  .num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .ref { color: #8a93a0; font-size: 8.5pt; }
  .none { color: #8a93a0; font-style: italic; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  footer { position: fixed; bottom: -12mm; left: 0; right: 0; font-size: 7.5pt; color: #5b6573; display: flex; justify-content: space-between; }${platform === 'darwin' ? ' footer { display: none; }' : ''}
  main { padding-bottom: 6mm; }
</style></head>
<body>
<footer><span>${esc(PRODUCT_NAME)} · ${licence} · ${esc(longDate(r.today))}</span><span>${esc(r.practice)} — practice report</span></footer>
<main>
<header>
  <h1>${esc(r.practice)} — practice report</h1>
  <div class="sub">${esc(longDate(r.today))} · prepared for ${esc(r.preparedFor)} · ${r.scope === 'own' ? 'the clients assigned to you' : 'the whole practice'}</div>
  <div class="licence">${esc(PRODUCT_NAME)} · ${licence}</div>
</header>

<h2>At a glance</h2>
<div class="cards">
  <div class="card"><b>${n(r.clients.live)}</b><span>clients${r.clients.noLonger ? ` (and ${n(r.clients.noLonger)} no longer)` : ''}</span></div>
  <div class="card"><b>${n(r.deadlines.overdue)}</b><span>deadlines overdue · ${n(r.deadlines.within30)} due in 30 days</span></div>
  <div class="card"><b>${money(r.money.owedPence)}</b><span>owed by ${n(r.money.clientsOwing)} client${r.money.clientsOwing === 1 ? '' : 's'} · ${money(r.money.overduePence)} overdue</span></div>
  <div class="card"><b>${n(r.work.overdueTasks)}</b><span>tasks overdue of ${n(r.work.openTasks)} open</span></div>
</div>

<h2>Deadlines</h2>
<table><thead><tr><th>Kind of work</th><th class="num">Overdue</th><th class="num">Due in 30 days</th><th class="num">Due in 90 days</th></tr></thead>
<tbody>${deadlineRows}</tbody></table>

<h2>What clients owe</h2>
<div class="two">
  <table><tbody>${rows([
    ['Invoiced', money(r.money.invoicedPence)],
    ['Received', money(r.money.receivedPence)],
    ['Owed', money(r.money.owedPence)],
    ['Of which overdue', money(r.money.overduePence)],
    ['Held as credit', money(r.money.creditPence)],
    ['Work not yet billed', money(r.money.unbilledWipPence)]
  ])}</tbody></table>
  <table><thead><tr><th>Days past due</th><th class="num">Owed</th></tr></thead><tbody>${rows(r.money.aged.map((b) => [esc(b.label), money(b.pence)]))}</tbody></table>
</div>
<h2>Clients owing the most</h2>
<table><thead><tr><th>Client</th><th class="num">Owed</th><th class="num">Overdue</th></tr></thead><tbody>${owing}</tbody></table>

<h2>Compliance</h2>
<table><tbody>${rows([
    ['Clients with no AML check', n(r.compliance.amlNoCheck)],
    ['AML reviews overdue', n(r.compliance.amlReviewOverdue)],
    ['Clients rated high risk', n(r.compliance.amlHighRisk)],
    ['Data issues open', `${n(r.compliance.openIssues)}${r.compliance.issuesNeedFixing ? ` (${n(r.compliance.issuesNeedFixing)} marked error)` : ''}`],
    ['Onboarding gaps', `${n(r.compliance.onboardingGaps)} across ${n(r.compliance.clientsWithGaps)} client${r.compliance.clientsWithGaps === 1 ? '' : 's'}`]
  ])}</tbody></table>

<h2>Clients</h2>
<div class="two">
  <table><thead><tr><th>Status</th><th class="num">Clients</th></tr></thead><tbody>${statusRows}</tbody></table>
  <table><thead><tr><th>Type</th><th class="num">Clients</th></tr></thead><tbody>${typeRows}</tbody></table>
</div>

<h2>Work</h2>
<table><tbody>${rows([
    ['Open tasks', n(r.work.openTasks)],
    ['Tasks past their due date', n(r.work.overdueTasks)],
    ['Work in progress entries not yet billed', n(r.work.unbilledEntries)]
  ])}</tbody></table>
</main>
</body></html>`
}

/** Saves the report as a PDF where the person chooses. The file is named for the licensed firm. */
export async function exportPracticeReport(db: Db, actor: Actor, platform: BackupPlatform, now: Date = new Date()): Promise<ReportExportResult> {
  const report = practiceReport(db, actor, now)
  const path = await platform.chooseSavePath({
    title: 'Save the practice report',
    defaultPath: licensedFileName('Practice report', 'pdf', firmName(db), now),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (!path) return { saved: false, path: null }
  const pdf = await platform.renderPdf(practiceReportHtml(report))
  const saved = path.toLowerCase().endsWith('.pdf') ? path : `${path}.pdf`
  writeFileAtomic(saved, pdf, { mode: 0o600 })
  recordChange(db, actor, { action: 'reports.exportPdf', entity: 'practice_report', summary: `Saved the practice report as a PDF (${report.scope === 'own' ? 'their own clients' : 'the whole practice'})`, after: { path: saved, scope: report.scope, licensedTo: report.licensedTo } }, now)
  return { saved: true, path: saved }
}
