/**
 * Risk: every live client the person may see, scored out of 100 from
 * reasons a person can check and act on, so the score is never a black box.
 * A winding-down client (Ceased or Dissolved, or dissolved at Companies
 * House, but not a former client) is listed too while it has overdue
 * deadlines, scored on those alone: its final returns still count until
 * they are closed (07 §36.5). A former client is left out.
 *
 *   Deadlines        overdue: 15 for the first, 5 for each more (35 at most);
 *                    10 more when the oldest is over 90 days late
 *   Fees             overdue 10; 6 more when some are over 90 days late
 *   AML              no check 8 · due diligence not complete 6 · review
 *                    overdue 6 · high risk 8 (the aml domain's standing)
 *   Onboarding       no engagement letter 5 · no agent authorisation (64-8) 3
 *                    (the compliance domain's gaps, so a gap marked provided
 *                    or waived there isn't counted here)
 *   Data issues      open ones: 3 each marked error, 1 each warning (8 at most)
 *   Companies House  a status on the client record other than active 30
 *                    (the integrations domain's daily check adds strike-off
 *                    notices and overdue filings through the registry)
 *   HMRC             penalty points, late-payment penalties, VAT overdue and
 *                    an authorisation lost (the integrations domain's, through
 *                    the registry)
 *
 * The score is the total, at most 100: high 45 and over, medium 25 to 44,
 * low under 25, clear at 0. Missing paperwork alone keeps a client low;
 * overdue filings, Companies House red flags and unpaid fees move it up.
 * Reasons that apply to nearly every client are also reported once, as
 * practice-wide gaps. Every figure comes from the domain that owns it
 * (openDeadlines, allClientReceivables, the AML standing, the onboarding
 * gaps), so each reason matches the screen it opens.
 */
import { RISK_POINTS, type ClientRisk, type RiskBand, type RiskClient, type RiskPracticeGap, type RiskReason, type RiskReasonCount, type RiskReport, type RiskTarget } from '@shared/contracts/analytics'
import { riskBandFor } from '@shared/domain/risk'
import type { ClientType, PersonRef } from '@shared/contracts/clients'
import { companyStatusLabel, companyStatusNeedsLook, isNoLongerClient } from '@shared/domain/client-status'
import { formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import type { Actor } from '@shared/domain/roles'
import { clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { standingFor } from '../aml'
import { gapsWorklist, openDeadlines } from '../compliance'
import { deadlineClientsSql } from '../compliance/deadlines'
import { allClientReceivables } from '../work'
import { riskReasonSources, type RiskReasonFor } from './registry'

/** What each reason is called in the filter and the practice-wide gaps. */
export const RISK_REASON_LABELS: Readonly<Record<string, string>> = {
  deadlines: 'Overdue deadlines',
  deadlines_long: 'Overdue for over 90 days',
  ch_strike_off: 'Strike-off proposed',
  ch_status: 'Companies House status',
  ch_accounts: 'Accounts overdue at Companies House',
  ch_confirmation: 'Confirmation statement overdue at Companies House',
  ch_insolvency: 'Insolvency history at Companies House',
  ch_not_found: 'Company number not found at Companies House',
  aml_missing: 'No AML check',
  aml_incomplete: 'Due diligence not complete',
  aml_review: 'AML review overdue',
  high_risk: 'High risk',
  engagement_letter: 'No engagement letter',
  authorisation_missing: 'No agent authorisation (64-8)',
  authorisation_expired: 'Authorisation expired',
  authorisation_expiring: 'Authorisation expiring',
  vat_penalty_points: 'VAT penalty points',
  vat_late_payment: 'VAT late-payment penalties',
  vat_overdue: 'VAT overdue at HMRC',
  hmrc_authorisation_lost: 'HMRC authorisation lost',
  data_issues: 'Data issues',
  fees_overdue: 'Fees overdue',
  fees_long: 'Fees over 90 days'
}

const reasonLabel = (code: string): string => RISK_REASON_LABELS[code] ?? code.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** A reason that applies to at least this share of clients (and to 10 or more) is a practice-wide gap. */
const PRACTICE_WIDE = 0.9
const PRACTICE_WIDE_MIN_CLIENTS = 10

const PRACTICE_GAPS: ReadonlyArray<{ code: string; what: string; target: RiskTarget }> = [
  { code: 'aml_missing', what: 'an AML check', target: { route: 'aml', label: 'Open AML' } },
  { code: 'engagement_letter', what: 'an engagement letter', target: { route: 'onboardingGaps', label: 'Open Onboarding gaps' } },
  { code: 'authorisation_missing', what: 'an agent authorisation', target: { route: 'onboardingGaps', label: 'Open Onboarding gaps' } }
]

const daysText = (n: number): string => `${n.toLocaleString('en-GB')} day${n === 1 ? '' : 's'}`
const longDate = (d: CivilDate): string => formatCivilDate(d, 'long')

interface ClientRow {
  id: number
  code: string
  name: string
  type: ClientType
  status: string | null
  company_status: string | null
  assigned_to: number | null
  assignee_name: string | null
}

interface ReasonContext {
  db: Db
  actor: Actor
  /** The live clients; a winding-down client is scored on its deadlines alone. */
  clients: readonly ClientRow[]
  clientIds: readonly number[]
  now: Date
  today: CivilDate
}

type BuiltIn = (ctx: ReasonContext) => RiskReasonFor[]

const fileTarget = (clientId: number, tab: string, label: string): RiskTarget => ({ route: 'clientFile', params: { clientId, tab }, label })

// ── Built-in sources ────────────────────────────────────────────────────────

/** Overdue deadlines, from the one open-deadline list Home and Deadlines show. */
const deadlineReasons: BuiltIn = ({ db, actor, now }) => {
  const overdue = new Map<number, { count: number; oldest: number }>()
  for (const d of openDeadlines(db, actor, { includeOverdue: true, withinDays: 0, now })) {
    if (d.daysLeft >= 0) continue
    const o = overdue.get(d.client.id) ?? { count: 0, oldest: 0 }
    o.count += 1
    o.oldest = Math.max(o.oldest, -d.daysLeft)
    overdue.set(d.client.id, o)
  }
  const out: RiskReasonFor[] = []
  for (const [clientId, o] of overdue) {
    const target = fileTarget(clientId, 'deadlines', 'Open the client’s deadlines')
    out.push({
      clientId,
      code: 'deadlines',
      points: Math.min(RISK_POINTS.overdueCap, RISK_POINTS.overdueFirst + RISK_POINTS.overdueMore * (o.count - 1)),
      label: o.count === 1 ? `A deadline is overdue, by ${daysText(o.oldest)}` : `${o.count} deadlines overdue, the oldest by ${daysText(o.oldest)}`,
      target
    })
    if (o.oldest > 90) out.push({ clientId, code: 'deadlines_long', points: RISK_POINTS.overdueLong, label: 'Overdue for more than 90 days', target })
  }
  return out
}

/** Fees overdue, worked out exactly as Billing does. */
const feeReasons: BuiltIn = ({ db, actor, now }) => {
  const out: RiskReasonFor[] = []
  for (const a of allClientReceivables(db, actor, now)) {
    if (a.overduePence <= 0) continue
    const target: RiskTarget = { route: 'billing', params: { tab: 'owed' }, label: 'Open Billing' }
    out.push({ clientId: a.client.id, code: 'fees_overdue', points: RISK_POINTS.feesOverdue, label: `${formatPence(a.overduePence)} of fees overdue`, target })
    if (a.aged.over90 > 0) out.push({ clientId: a.client.id, code: 'fees_long', points: RISK_POINTS.feesLong, label: `${formatPence(a.aged.over90)} of it over 90 days`, target })
  }
  return out
}

interface LatestCheckRow {
  client_id: number
  checks: number
  outcome: 'pending' | 'verified' | 'not_verified'
  review_due_on: CivilDate
  risk_level: 'low' | 'medium' | 'high'
}

/** The aml domain's standing for each client: no check, due diligence not complete, review overdue, high risk. */
const amlReasons: BuiltIn = ({ db, clientIds, today }) => {
  if (clientIds.length === 0) return []
  const latest = new Map<number, LatestCheckRow>()
  for (const r of db
    .prepare(
      `SELECT a.client_id, a.outcome, a.review_due_on, a.risk_level, (SELECT count(*) FROM aml_checks x WHERE x.client_id = a.client_id) AS checks
         FROM aml_checks a
        WHERE a.client_id IN (SELECT value FROM json_each(?))
          AND a.id = (SELECT x.id FROM aml_checks x WHERE x.client_id = a.client_id ORDER BY x.checked_on DESC, x.id DESC LIMIT 1)`
    )
    .all(JSON.stringify(clientIds)) as LatestCheckRow[]) {
    latest.set(r.client_id, r)
  }
  const out: RiskReasonFor[] = []
  for (const clientId of clientIds) {
    const row = latest.get(clientId) ?? null
    const standing = standingFor(row, row?.checks ?? 0, today, false)
    const target = fileTarget(clientId, 'aml', 'Open the client’s AML tab')
    if (standing.state === 'none') out.push({ clientId, code: 'aml_missing', points: RISK_POINTS.amlMissing, label: 'No AML check recorded', target })
    else if (standing.state === 'pending' || standing.state === 'not_verified') {
      out.push({ clientId, code: 'aml_incomplete', points: RISK_POINTS.amlIncomplete, label: standing.state === 'pending' ? 'Customer due diligence not complete: evidence awaited' : 'Customer due diligence not complete: the client wasn’t verified', target })
    } else if (standing.state === 'overdue' && standing.reviewDueOn) {
      out.push({ clientId, code: 'aml_review', points: RISK_POINTS.amlReview, label: `AML review overdue since ${longDate(standing.reviewDueOn)}`, target })
    }
    if (standing.riskLevel === 'high') out.push({ clientId, code: 'high_risk', points: RISK_POINTS.highRisk, label: 'High risk on the AML check', target })
  }
  return out
}

/** Onboarding gaps the compliance domain still reports: the engagement letter and the 64-8. */
const onboardingReasons: BuiltIn = ({ db, actor, clientIds }) => {
  if (clientIds.length === 0) return []
  const wanted = new Set(clientIds)
  const out: RiskReasonFor[] = []
  for (const row of gapsWorklist(db, actor).rows) {
    if (!wanted.has(row.client.id)) continue
    for (const gap of row.gaps) {
      if (gap.key === 'engagement_letter') {
        out.push({ clientId: row.client.id, code: 'engagement_letter', points: RISK_POINTS.engagementLetter, label: 'No engagement letter recorded', target: fileTarget(row.client.id, 'overview', 'Open the client file') })
      } else if (gap.key === 'signed_64_8') {
        out.push({ clientId: row.client.id, code: 'authorisation_missing', points: RISK_POINTS.noAuthorisation, label: 'No agent authorisation (64-8) recorded', target: fileTarget(row.client.id, 'references', 'Open the client’s references') })
      }
    }
  }
  return out
}

/** Open data issues: 3 for each marked error, 1 for each warning, 8 at most. */
const issueReasons: BuiltIn = ({ db, clientIds }) => {
  if (clientIds.length === 0) return []
  const out: RiskReasonFor[] = []
  for (const r of db
    .prepare(
      `SELECT client_id, sum(CASE WHEN severity = 'error' THEN 1 ELSE 0 END) AS errors, sum(CASE WHEN severity = 'warning' THEN 1 ELSE 0 END) AS warnings, count(*) AS total
         FROM data_issues WHERE client_id IN (SELECT value FROM json_each(?)) AND status IN ('open', 'in_progress') GROUP BY client_id`
    )
    .all(JSON.stringify(clientIds)) as Array<{ client_id: number; errors: number; warnings: number; total: number }>) {
    const points = Math.min(RISK_POINTS.issuesCap, r.errors * RISK_POINTS.issueError + r.warnings * RISK_POINTS.issueWarning)
    if (points <= 0) continue
    out.push({
      clientId: r.client_id,
      code: 'data_issues',
      points,
      label: `${r.total} data issue${r.total === 1 ? '' : 's'} open${r.errors ? ` (${r.errors} marked error)` : ''}`,
      target: { route: 'issues', params: { clientId: r.client_id }, label: 'Open the issues' }
    })
  }
  return out
}

/** The Companies House status on the client record, before the daily check has anything richer to say. */
const companyStatusReasons: BuiltIn = ({ clients }) =>
  clients
    .filter((c) => companyStatusNeedsLook(c.company_status))
    .map((c) => ({
      clientId: c.id,
      code: 'ch_status',
      points: RISK_POINTS.companyStatus,
      label: `Companies House status: ${(companyStatusLabel(c.company_status) ?? c.company_status ?? '').toLowerCase()}, on the client record`,
      target: fileTarget(c.id, 'companiesHouse', 'Open the client’s Companies House tab')
    }))

const BUILT_IN: ReadonlyArray<{ id: string; reasons: BuiltIn }> = [
  { id: 'deadlines', reasons: deadlineReasons },
  { id: 'fees', reasons: feeReasons },
  { id: 'aml', reasons: amlReasons },
  { id: 'onboarding', reasons: onboardingReasons },
  { id: 'issues', reasons: issueReasons },
  { id: 'companyStatus', reasons: companyStatusReasons }
]

// ── The report ──────────────────────────────────────────────────────────────

/** The clients whose deadlines count: live and winding-down ones, never a former client. */
function clientRows(db: Db, actor: Actor): ClientRow[] {
  const scope = clientScopeSql(actor, 'c')
  return db
    .prepare(
      `SELECT c.id, c.code, c.name, c.type, c.status, c.company_status, c.assigned_to, u.name AS assignee_name
         FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${deadlineClientsSql('c')} AND ${scope.sql}
        ORDER BY c.name COLLATE NOCASE, c.id`
    )
    .all(...scope.params) as ClientRow[]
}

const toClient = (c: ClientRow): RiskClient => ({ id: c.id, code: c.code, name: c.name, type: c.type })
const toPerson = (c: ClientRow): PersonRef | null => (c.assigned_to !== null && c.assignee_name !== null ? { id: c.assigned_to, name: c.assignee_name } : null)

/** A reason as a source gave it, checked and tidied; null when it can't be used. */
function tidy(source: string, r: RiskReasonFor, known: ReadonlySet<number>): (RiskReason & { clientId: number }) | null {
  if (!known.has(r.clientId)) return null
  const points = Math.round(Number(r.points))
  if (!Number.isFinite(points) || points <= 0) return null
  const code = String(r.code ?? '').trim()
  const label = String(r.label ?? '').trim()
  if (!code || !label) return null
  return { clientId: r.clientId, code, points: Math.min(100, points), label, target: r.target ?? null, source }
}

/** The risk list for the clients this person may see, highest first. */
export function riskReport(db: Db, actor: Actor, now: Date = new Date()): RiskReport {
  const today = todayInLondon(now)
  const deadlineClients = clientRows(db, actor)
  const clients = deadlineClients.filter((c) => !isNoLongerClient({ status: c.status, companyStatus: c.company_status }))
  const clientIds = clients.map((c) => c.id)
  const known = new Set(clientIds)
  // A winding-down client's overdue deadlines still count until closed; nothing else is scored for it.
  const deadlineKnown = new Set(deadlineClients.map((c) => c.id))
  const ctx: ReasonContext = { db, actor, clients, clientIds, now, today }

  // Every reason, one per code per client: the higher points win when two sources give the same code.
  const byClient = new Map<number, Map<string, RiskReason>>()
  const keep = (r: (RiskReason & { clientId: number }) | null): void => {
    if (!r) return
    const m = byClient.get(r.clientId) ?? new Map<string, RiskReason>()
    const { clientId, ...reason } = r
    const existing = m.get(reason.code)
    if (!existing || reason.points > existing.points) m.set(reason.code, reason)
    byClient.set(clientId, m)
  }
  const sources: string[] = []
  for (const s of BUILT_IN) {
    sources.push(s.id)
    for (const r of s.reasons(ctx)) keep(tidy(s.id, r, s.id === 'deadlines' ? deadlineKnown : known))
  }
  for (const s of riskReasonSources()) {
    sources.push(s.id)
    for (const r of s.reasons(db, clientIds, now)) keep(tidy(s.id, r, known))
  }

  const listed = deadlineClients.filter((c) => known.has(c.id) || byClient.has(c.id))
  const rows: ClientRisk[] = listed.map((c) => {
    const reasons = [...(byClient.get(c.id)?.values() ?? [])].sort((a, b) => b.points - a.points || a.label.localeCompare(b.label, 'en-GB'))
    const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0))
    return { client: toClient(c), assignee: toPerson(c), score, band: riskBandFor(score), reasons }
  })
  rows.sort((a, b) => b.score - a.score || a.client.name.localeCompare(b.client.name, 'en-GB', { sensitivity: 'base' }))

  const counts: Record<RiskBand, number> = { high: 0, medium: 0, low: 0, clear: 0 }
  const reasonCounts = new Map<string, number>()
  const people = new Map<number, PersonRef>()
  for (const r of rows) {
    counts[r.band] += 1
    for (const f of r.reasons) reasonCounts.set(f.code, (reasonCounts.get(f.code) ?? 0) + 1)
    if (r.assignee) people.set(r.assignee.id, r.assignee)
  }
  const reasons: RiskReasonCount[] = [...reasonCounts.entries()].map(([code, n]) => ({ code, label: reasonLabel(code), clients: n })).sort((a, b) => b.clients - a.clients || a.label.localeCompare(b.label, 'en-GB'))

  // Paperwork missing for nearly everyone is a gap in the practice's records, best put right once.
  const practiceGaps: RiskPracticeGap[] = PRACTICE_GAPS.flatMap(({ code, what, target }) => {
    const n = reasonCounts.get(code) ?? 0
    if (rows.length < PRACTICE_WIDE_MIN_CLIENTS || n < rows.length * PRACTICE_WIDE) return []
    return [{ code, clients: n, text: `${n.toLocaleString('en-GB')} of ${rows.length.toLocaleString('en-GB')} clients have no record of ${what}.`, target }]
  })

  return {
    rows,
    counts,
    reasons,
    practiceGaps,
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB')),
    sources,
    scope: seesAllClients(actor) ? 'practice' : 'own',
    today
  }
}

/** The list as a spreadsheet: one row per client, the reasons in one cell. */
export function riskCsvRows(rows: readonly ClientRisk[]): string[][] {
  return rows.map((r) => [r.client.name, r.client.code, String(r.score), r.band === 'clear' ? 'Nothing found' : r.band.charAt(0).toUpperCase() + r.band.slice(1), r.assignee?.name ?? '', r.reasons.map((f) => `${f.label} (${f.points})`).join('; ')])
}

export const RISK_CSV_HEADER = ['Client', 'Client code', 'Score', 'Band', 'Looked after by', 'Reasons'] as const
