/**
 * Reasons a client is at risk, from this domain, for the analytics domain's
 * Risk screen to add to its own (overdue deadlines, open issues, missing AML
 * and so on):
 *
 *   companiesHouseRiskReasons(db, clientIds)
 *       Companies House red flags as last seen by the daily check or the
 *       stream: a strike-off proposal, a status other than active, accounts
 *       or a confirmation statement overdue at Companies House, insolvency
 *       history, and a company number not found on the register. Each
 *       reason has points, a label and where to deal with it.
 *
 *   registerRiskReasonSource({ id, reasons })  /  riskReasonsFor(db, clientIds, now)
 *       A small registry, so analytics can ask every source at once rather
 *       than import each domain. Companies House registers itself from
 *       registerIntegrationsHandlers(); analytics calls riskReasonsFor().
 */
import { STRIKE_OFF_DETAIL, isRedStatus } from '@shared/contracts/integrations'
import { companyStatusLabel } from '@shared/domain/client-status'
import type { Db } from '../db/connection'

export interface RiskReason {
  /** 'ch_strike_off', 'ch_accounts_overdue'. */
  code: string
  /** 'Proposal to strike off at Companies House'. */
  label: string
  /** Out of 100 across every reason; Risk caps the total. */
  points: number
  severity: 'high' | 'medium' | 'low'
  /** Where to deal with it. */
  route: { id: string; params: Record<string, string | number> }
}

export interface RiskReasonSource {
  /** Unique: '<domain>.<what>'. */
  id: string
  reasons(db: Db, clientIds: readonly number[], now: Date): Map<number, RiskReason[]>
}

const sources = new Map<string, RiskReasonSource>()

export function registerRiskReasonSource(source: RiskReasonSource): void {
  sources.set(source.id, source)
}

export function clearRiskReasonSources(): void {
  sources.clear()
}

export function riskReasonSources(): RiskReasonSource[] {
  return [...sources.values()]
}

/** Every registered source's reasons for these clients, merged. */
export function riskReasonsFor(db: Db, clientIds: readonly number[], now: Date = new Date()): Map<number, RiskReason[]> {
  const out = new Map<number, RiskReason[]>()
  for (const source of sources.values()) {
    for (const [clientId, reasons] of source.reasons(db, clientIds, now)) {
      if (!reasons.length) continue
      out.set(clientId, [...(out.get(clientId) ?? []), ...reasons])
    }
  }
  return out
}

interface StateRow {
  id: number
  status: string | null
  status_detail: string | null
  accounts_overdue: number | null
  cs_overdue: number | null
  has_insolvency_history: number | null
  problem: string | null
}

/**
 * Every character JavaScript's `\s` matches, with '.' and '-': what
 * `companyNumber()` strips before it reads a number.
 */
const STRIPPED = [
  0x20, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0xa0, 0x1680,
  ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
  0x2e, 0x2d
]

/**
 * `companyNumber()` in SQL, for the column `column`: the number stripped and
 * in capitals, eight digits padded with zeros, two letters and up to six
 * digits padded after the letters, any other eight letters and digits as
 * they are, and NULL for anything else. GLOB is case-sensitive and, like
 * the regular expressions, matches ASCII letters and digits only.
 */
function companyNumberSql(column: string): string {
  const raw = STRIPPED.reduce((sql, code) => `replace(${sql}, char(${code}), '')`, `upper(${column})`)
  return `(SELECT CASE
      WHEN r <> '' AND length(r) <= 8 AND r NOT GLOB '*[^0-9]*' THEN substr('00000000' || r, -8)
      WHEN length(r) BETWEEN 3 AND 8 AND substr(r, 1, 2) GLOB '[A-Z][A-Z]' AND substr(r, 3) NOT GLOB '*[^0-9]*' THEN substr(r, 1, 2) || substr('000000' || substr(r, 3), -6)
      WHEN length(r) = 8 AND r NOT GLOB '*[^A-Z0-9]*' THEN r
    END FROM (SELECT ${raw} AS r))`
}

/** One statement for every client asked about: each client joined to the last state of its company, on the normalised number. */
const STATE_SQL = `SELECT c.id, s.status, s.status_detail, s.accounts_overdue, s.cs_overdue, s.has_insolvency_history, s.problem
  FROM clients c JOIN ch_company_state s ON s.company_number = ${companyNumberSql('c.company_number')}
  WHERE c.company_number IS NOT NULL AND c.id IN (SELECT value FROM json_each(?))`

/** Companies House red flags for these clients, as last seen. Clients without a check, or whose company is dissolved (no longer clients), give nothing. One query, whatever the number of clients. */
export function companiesHouseRiskReasons(db: Db, clientIds: readonly number[]): Map<number, RiskReason[]> {
  const out = new Map<number, RiskReason[]>()
  if (!clientIds.length) return out
  const states = new Map<number, StateRow>()
  for (const row of db.prepare(STATE_SQL).all(JSON.stringify(clientIds)) as StateRow[]) states.set(row.id, row)
  // In the order asked, as before.
  for (const id of clientIds) {
    const r = states.get(id)
    if (!r || out.has(id)) continue
    const route = { id: 'clientFile', params: { clientId: id, tab: 'companiesHouse' } }
    const reasons: RiskReason[] = []
    if (r.status_detail === STRIKE_OFF_DETAIL) reasons.push({ code: 'ch_strike_off', label: 'Proposal to strike off at Companies House', points: 30, severity: 'high', route })
    if (r.status && r.status !== 'dissolved' && isRedStatus(r.status)) reasons.push({ code: 'ch_status', label: `${companyStatusLabel(r.status)} at Companies House`, points: 25, severity: 'high', route })
    if (r.accounts_overdue === 1) reasons.push({ code: 'ch_accounts_overdue', label: 'Accounts overdue at Companies House', points: 20, severity: 'medium', route })
    if (r.cs_overdue === 1) reasons.push({ code: 'ch_confirmation_overdue', label: 'Confirmation statement overdue at Companies House', points: 15, severity: 'medium', route })
    if (r.has_insolvency_history === 1) reasons.push({ code: 'ch_insolvency', label: 'Insolvency history at Companies House', points: 10, severity: 'medium', route })
    if (r.problem?.startsWith('Not found')) reasons.push({ code: 'ch_not_found', label: 'Company number not found at Companies House', points: 5, severity: 'low', route: { id: 'clientFile', params: { clientId: id, tab: 'overview' } } })
    if (reasons.length) out.set(id, reasons)
  }
  return out
}

export const COMPANIES_HOUSE_RISK_SOURCE: RiskReasonSource = { id: 'integrations.companiesHouse', reasons: (db, ids) => companiesHouseRiskReasons(db, ids) }
