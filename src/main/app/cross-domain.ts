/**
 * Where domains that were built side by side meet: registered once, after
 * every domain's handlers (start-up step 6, and the tests' registry).
 *
 *   Risk ← Companies House   the daily check's red flags (integrations)
 *   Risk ← authorisations    requests and posted codes expired or close to it (references)
 *   Risk ← HMRC              penalty points at or near the threshold, late-payment
 *                            penalties accruing, VAT overdue, authorisation lost (integrations)
 *   Security ← vault         the vault tile on Security → Overview (references)
 *
 * Each domain keeps its own rule; this file only translates one domain's
 * shape into another's, so a figure on Risk or Security is the one the
 * client file shows.
 */
import { RISK_POINTS, type SecurityVaultTile } from '@shared/contracts/analytics'
import { addDays, todayInLondon } from '@shared/domain/dates'
import { liveClientsSql } from '@shared/domain/client-status'
import type { Db } from '../db/connection'
import { hmrcRiskReasons } from '../integrations/hmrc/risk'
import { companiesHouseRiskReasons } from '../integrations/risk-reasons'
import { registerRiskReasonSource, registerVaultStatusSource, type RiskReasonFor } from '../records/analytics'
import { vaultStatus } from '../references'

/**
 * Companies House codes as the Risk screen names them, and their points:
 * RISK_POINTS, the only set. The integrations domain says which flags a
 * client has; Risk alone says what each is worth. A code not listed here
 * isn't scored.
 */
const CH_CODES: Readonly<Record<string, { code: string; points: number }>> = {
  ch_strike_off: { code: 'ch_strike_off', points: RISK_POINTS.strikeOff },
  ch_status: { code: 'ch_status', points: RISK_POINTS.companyStatus },
  ch_accounts_overdue: { code: 'ch_accounts', points: RISK_POINTS.chAccountsOverdue },
  ch_confirmation_overdue: { code: 'ch_confirmation', points: RISK_POINTS.chConfirmationOverdue },
  ch_insolvency: { code: 'ch_insolvency', points: RISK_POINTS.chInsolvency },
  ch_not_found: { code: 'ch_not_found', points: RISK_POINTS.chNotFound }
}

export function companiesHouseReasons(db: Db, clientIds: readonly number[]): RiskReasonFor[] {
  const out: RiskReasonFor[] = []
  for (const [clientId, reasons] of companiesHouseRiskReasons(db, clientIds)) {
    for (const r of reasons) {
      const mapped = CH_CODES[r.code]
      if (!mapped) continue
      const tab = r.route.params.tab
      out.push({
        clientId,
        code: mapped.code,
        points: mapped.points,
        label: r.label,
        target: { route: r.route.id, params: r.route.params, label: tab === 'companiesHouse' ? 'Open Companies House' : 'Open the client file' }
      })
    }
  }
  return out
}

/** A request or posted code this close to its expiry counts as expiring. */
export const AUTHORISATION_EXPIRING_DAYS = 7

/**
 * Agent authorisations that need chasing: a request or posted code past its
 * expiry (expired), or within a week of it (expiring), plus one that
 * HMRC has marked expired with nothing active for the same service since.
 * A client with no authorisation at all is the onboarding gaps' reason
 * ('authorisation_missing'), so it isn't counted twice here.
 */
export function authorisationReasons(db: Db, clientIds: readonly number[], now: Date): RiskReasonFor[] {
  if (!clientIds.length) return []
  const today = todayInLondon(now)
  const soon = addDays(today, AUTHORISATION_EXPIRING_DAYS)
  const rows = db
    .prepare(
      `SELECT a.client_id, a.service, a.status, a.expires_on FROM agent_authorisations a JOIN clients c ON c.id = a.client_id
       WHERE a.client_id IN (SELECT value FROM json_each(?)) AND ${liveClientsSql('c')}
         AND (a.status IN ('requested', 'code_posted') OR (a.status = 'expired'
           AND NOT EXISTS (SELECT 1 FROM agent_authorisations b WHERE b.client_id = a.client_id AND b.service = a.service AND b.status IN ('active', 'requested', 'code_posted'))))`
    )
    .all(JSON.stringify(clientIds)) as Array<{ client_id: number; service: string; status: string; expires_on: string | null }>
  const expired = new Map<number, number>()
  const expiring = new Map<number, number>()
  for (const r of rows) {
    const gone = r.status === 'expired' || (r.expires_on !== null && r.expires_on < today)
    if (gone) expired.set(r.client_id, (expired.get(r.client_id) ?? 0) + 1)
    else if (r.expires_on !== null && r.expires_on <= soon) expiring.set(r.client_id, (expiring.get(r.client_id) ?? 0) + 1)
  }
  const target = (clientId: number): RiskReasonFor['target'] => ({ route: 'clientFile', params: { clientId, tab: 'references' }, label: 'Open the client’s references' })
  const words = (n: number, what: string): string => (n === 1 ? `An agent authorisation ${what}` : `${n} agent authorisations ${what}`)
  return [
    ...[...expired].map(([clientId, n]) => ({ clientId, code: 'authorisation_expired', points: RISK_POINTS.authorisationExpired, label: words(n, 'expired before it was completed'), target: target(clientId) })),
    ...[...expiring].map(([clientId, n]) => ({ clientId, code: 'authorisation_expiring', points: RISK_POINTS.authorisationExpiring, label: words(n, `expiring within ${AUTHORISATION_EXPIRING_DAYS} days`), target: target(clientId) }))
  ]
}

/** HMRC's reasons as Risk takes them: the points, label and target are the integrations domain's own. */
export function hmrcReasons(db: Db, clientIds: readonly number[], now: Date): RiskReasonFor[] {
  return hmrcRiskReasons(db, clientIds, now).map((r) => ({ clientId: r.clientId, code: r.code, points: r.points, label: r.label, target: r.target }))
}

export function vaultTile(db: Db, now: Date, status: ReturnType<typeof vaultStatus>): SecurityVaultTile {
  const flags = db
    .prepare(
      `SELECT (SELECT count(*) FROM credential_vault WHERE login_id IS NULL OR login_id = '') AS no_user_id,
              (SELECT count(*) FROM credential_vault v WHERE NOT EXISTS (SELECT 1 FROM credential_secrets s WHERE s.credential_id = v.id AND s.field = 'password')) AS no_password`
    )
    .get() as { no_user_id: number; no_password: number }
  const base = { setUp: status.setUp, unlocked: status.unlocked, locksAt: status.locksAt, logins: status.counts.logins, noUserId: flags.no_user_id, noPassword: flags.no_password }
  if (!status.setUp) return { ...base, tone: 'off', text: 'Not set up yet. The vault keeps government sign-ins and authorisation codes sealed under their own passphrase; a partner sets it up in Settings → Vault.' }
  if (status.sheet.last === null || status.sheet.outOfDate) {
    return { ...base, tone: 'attention', text: status.sheet.outOfDate ? 'The passphrase sheet on file is for an earlier passphrase. A partner should print it again in Settings → Vault.' : 'Set up, but the passphrase sheet hasn’t been printed. Without it, a forgotten passphrase loses every stored login.' }
  }
  const follow = status.counts.toFollowUp
  const state = status.unlocked ? `Unlocked until ${new Date(status.locksAt ?? now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}` : 'Locked'
  const held = `${status.counts.logins.toLocaleString('en-GB')} login${status.counts.logins === 1 ? '' : 's'} held`
  if (follow > 0) return { ...base, tone: 'attention', text: `${state}. ${held}; ${follow.toLocaleString('en-GB')} to follow up (no user ID or no password).` }
  return { ...base, tone: 'ok', text: `${state}. ${held}, each sealed under the vault’s passphrase.` }
}

export function registerCrossDomainSources(): void {
  registerRiskReasonSource({ id: 'companiesHouse', reasons: (db, clientIds) => companiesHouseReasons(db, clientIds) })
  registerRiskReasonSource({ id: 'authorisations', reasons: (db, clientIds, now) => authorisationReasons(db, clientIds, now) })
  registerRiskReasonSource({ id: 'hmrc', reasons: (db, clientIds, now) => hmrcReasons(db, clientIds, now) })
  registerVaultStatusSource((db, actor, now) => vaultTile(db, now, vaultStatus(db, actor, now)))
}
