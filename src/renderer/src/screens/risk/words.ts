/**
 * How the Risk screen narrows its list, as plain functions (no React) so
 * they are tested on their own.
 */
import type { ClientRisk, RiskBand } from '@shared/contracts/analytics'

export type RiskWhose = 'everyone' | 'mine' | 'unassigned' | `person:${number}`

export interface RiskFilters {
  band: RiskBand | 'all'
  whose: RiskWhose
  reason: string
  search: string
  me: number | null
  showClear: boolean
}

const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The rows a person picked: by band, whose, reason and name or code. */
export function filterRisks(rows: readonly ClientRisk[], f: RiskFilters): ClientRisk[] {
  const query = words(f.search)
  return rows.filter((r) => {
    if (f.band !== 'all' ? r.band !== f.band : !f.showClear && r.band === 'clear') return false
    if (f.whose === 'mine' && (f.me === null || r.assignee?.id !== f.me)) return false
    if (f.whose === 'unassigned' && r.assignee !== null) return false
    if (f.whose.startsWith('person:') && r.assignee?.id !== Number(f.whose.slice('person:'.length))) return false
    if (f.reason !== 'all' && !r.reasons.some((x) => x.code === f.reason)) return false
    if (query && !words(`${r.client.name} ${r.client.code}`).includes(query)) return false
    return true
  })
}

/** The sources that haven't registered yet, in words, so the screen says what isn't checked. */
export function unchecked(sources: readonly string[]): string[] {
  const out: string[] = []
  if (!sources.includes('companiesHouse')) out.push('Companies House red flags from the daily check')
  if (!sources.includes('authorisations')) out.push('expired or expiring agent authorisations')
  if (!sources.includes('hmrc')) out.push('HMRC penalty points, overdue VAT and lost authorisations')
  return out
}
