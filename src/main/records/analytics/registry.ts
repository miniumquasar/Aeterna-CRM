/**
 * Where other domains plug into the analytics screens.
 *
 *   registerRiskReasonSource({ id, reasons(db, clientIds, now) })
 *       A source of risk reasons the Risk screen scores. The built-in
 *       sources cover deadlines, fees, AML, onboarding gaps, data issues and
 *       the client record's Companies House status; integrations registers
 *       Companies House red flags (strike-off, overdue filings) and
 *       references its authorisations (missing, expired, expiring). Each
 *       reason names a client, a code, points on the RISK_POINTS scale, a
 *       sentence and where it is dealt with. One reason per code per
 *       client: when two sources give the same code, the higher points win,
 *       so a richer source supersedes a plainer one (Companies House's
 *       'ch_status' over the client record's).
 *
 *   registerVaultStatusSource((db, actor, now) => tile | null)
 *       How Security → Overview describes the vault once the references
 *       domain provides one. Until then the tile says the vault isn't set
 *       up on this copy yet.
 */
import type { RiskTarget, SecurityVaultTile } from '@shared/contracts/analytics'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'

export interface RiskReasonFor {
  clientId: number
  code: string
  points: number
  label: string
  target?: RiskTarget | null
}

export interface RiskReasonSource {
  /** Unique: 'companiesHouse', 'authorisations'. Registering the same id again replaces the earlier source. */
  id: string
  /** The reasons for these clients (and no others), as of `now`. May return nothing. */
  reasons(db: Db, clientIds: readonly number[], now: Date): RiskReasonFor[]
}

const sources = new Map<string, RiskReasonSource>()

export function registerRiskReasonSource(source: RiskReasonSource): void {
  if (!source.id.trim()) throw new Error('A risk reason source needs an id.')
  sources.set(source.id, source)
}

/** Forgets every registered source (tests). */
export function clearRiskReasonSources(): void {
  sources.clear()
}

export function riskReasonSources(): RiskReasonSource[] {
  return [...sources.values()]
}

export type VaultStatusSource = (db: Db, actor: Actor, now: Date) => SecurityVaultTile | null

let vaultSource: VaultStatusSource | null = null

export function registerVaultStatusSource(source: VaultStatusSource | null): void {
  vaultSource = source
}

export function vaultStatusSource(): VaultStatusSource | null {
  return vaultSource
}
