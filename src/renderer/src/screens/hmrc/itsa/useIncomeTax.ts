/**
 * The client file's Income Tax section, its state (07 §30.2 *Income Tax*,
 * R2; C11.13): the status for this tax year and, once HMRC has set it, the
 * next; the self-employment and property businesses, each with "Reporting
 * annually until {date}" while HMRC lets it report annually (never the word
 * HMRC no longer uses for it); the quarterly updates and the tax return
 * obligation; and, for a main agent only, the in-year estimate with HMRC's
 * disclaimer, the account balance with the payments on account, the
 * payments and the penalties. A supporting agent, or one whose type HMRC
 * hasn't confirmed, sees a chip saying so, and main never sends the main
 * agent's parts to it.
 *
 * Everything is read from the record (`hmrcItsa.client`), never from HMRC
 * directly, and refreshed when the sync changes the client's HMRC data.
 * IncomeTaxView.tsx draws what this returns; it holds no state of its own
 * (CLAUDE.md, State Separation). No NINO is ever held here.
 *
 *   const s = useIncomeTax(clientId)
 *   if (s.state === 'ready' && s.mainAgent) s.estimate?.disclaimer
 */
import { useQueryClient } from '@tanstack/react-query'
import type { CivilDate } from '@shared/domain/dates'
import type {
  HmrcAgentType,
  HmrcEnvironmentName,
  HmrcItsaBalanceInfo,
  HmrcItsaBusinessInfo,
  HmrcItsaBusinessType,
  HmrcItsaEstimateInfo,
  HmrcItsaObligationInfo,
  HmrcItsaPaymentsInfo,
  HmrcItsaPenaltiesInfo,
  HmrcItsaStatusInfo,
  HmrcItsaStatusName
} from '@shared/contracts/hmrc'
import type { Tone } from '@renderer/components/ui'
import { useApiEvent, useApiQuery } from '@renderer/lib/api'

/** The query a change to the client's HMRC data refreshes. */
export const CLIENT_ITSA_QUERIES = ['hmrcItsa.client'] as const

/** HMRC's status for a tax year in HMRC's own Income Tax wording (KB §F13). */
export const ITSA_STATUS_LABEL: Record<HmrcItsaStatusName, string> = {
  mtd_mandated: 'Making Tax Digital for Income Tax: required',
  mtd_voluntary: 'Making Tax Digital for Income Tax: signed up voluntarily',
  annual: 'Reporting annually',
  mtd_exempt: 'Exempt from Making Tax Digital for Income Tax',
  digitally_exempt: 'Digitally exempt',
  dormant: 'Dormant',
  no_status: 'No status from HMRC'
}

const STATUS_TONE: Record<HmrcItsaStatusName, Tone> = {
  mtd_mandated: 'accent',
  mtd_voluntary: 'info',
  annual: 'neutral',
  mtd_exempt: 'neutral',
  digitally_exempt: 'neutral',
  dormant: 'neutral',
  no_status: 'warning'
}

export const ITSA_BUSINESS_LABEL: Record<HmrcItsaBusinessType, string> = {
  self_employment: 'Self-employment',
  uk_property: 'UK property',
  foreign_property: 'Foreign property',
  property_unspecified: 'Property'
}

/** One tax year's status, ready to draw. */
export interface ItsaStatusRow {
  /** 'This tax year' or 'Next tax year'. */
  label: string
  taxYear: string
  status: HmrcItsaStatusInfo | null
  /** HMRC's status in words; "Not read from HMRC yet" when the record holds none. */
  statusLabel: string
  tone: Tone
}

/** One business, ready to draw. */
export interface ItsaBusinessRow {
  business: HmrcItsaBusinessInfo
  /** The trading name, or the business type when HMRC gives none. */
  name: string
  typeLabel: string
  /** "Reporting annually until {date}": the date, or null when the business reports quarterly. */
  reportingAnnuallyUntil: CivilDate | null
  ceased: boolean
}

/** One obligation, ready to draw. */
export interface ItsaObligationRow {
  obligation: HmrcItsaObligationInfo
  /** 'Quarterly update' or 'Tax return'. */
  kindLabel: string
  /** The business a quarterly update is for, by its name; null for the tax return. */
  businessName: string | null
  filed: boolean
}

/** Who the practice acts as: a chip for anything other than a confirmed main agent. */
export interface ItsaAgentChip {
  label: string
  /** Why the main agent's parts aren't shown. */
  note: string
}

export interface IncomeTaxReady {
  state: 'ready'
  clientId: number
  environment: HmrcEnvironmentName
  /** HMRC's Income Tax APIs are open in this environment (Release 2). */
  available: boolean
  hasNino: boolean
  authorised: boolean
  agentType: HmrcAgentType | null
  /** A confirmed main agent: the estimate, the account and the penalties are shown. */
  mainAgent: boolean
  /** "Supporting agent" (or not confirmed) where it applies; null for a main agent or before authorisation. */
  agentChip: ItsaAgentChip | null
  /** "HMRC as at {time}": the latest time anything here was read from HMRC; null when nothing has been. */
  asAt: string | null
  /** This tax year, then the next once HMRC has set it. */
  statuses: ItsaStatusRow[]
  businesses: ItsaBusinessRow[]
  /** Newest period first. */
  quarterlyUpdates: ItsaObligationRow[]
  /** Newest year first. */
  taxReturns: ItsaObligationRow[]
  /** Main agent only. */
  estimate: HmrcItsaEstimateInfo | null
  balance: HmrcItsaBalanceInfo | null
  payments: HmrcItsaPaymentsInfo | null
  penalties: HmrcItsaPenaltiesInfo | null
  /** "2 of 4 points": the late-submission points against HMRC's threshold; null without penalties. */
  pointsLine: string | null
  refresh: () => void
  refreshing: boolean
}

export type IncomeTaxState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | IncomeTaxReady

const latest = (values: Array<string | null | undefined>): string | null => values.reduce<string | null>((best, v) => (v && (!best || v > best) ? v : best), null)

function statusRow(label: string, taxYear: string, status: HmrcItsaStatusInfo | null): ItsaStatusRow {
  return { label, taxYear, status, statusLabel: status ? ITSA_STATUS_LABEL[status.status] : 'Not read from HMRC yet', tone: status ? STATUS_TONE[status.status] : 'neutral' }
}

/** The chip for an authorised agent that isn't a confirmed main agent. */
export function itsaAgentChip(authorised: boolean, agentType: HmrcAgentType | null): ItsaAgentChip | null {
  if (!authorised || agentType === 'main') return null
  if (agentType === 'supporting') {
    return { label: 'Supporting agent', note: 'As a supporting agent, the practice can’t see the client’s in-year estimate, Self Assessment account or penalties. The client’s main agent can.' }
  }
  return { label: 'Agent type not confirmed', note: 'HMRC hasn’t yet confirmed whether the practice is the client’s main or supporting agent, so the in-year estimate, account and penalties aren’t shown.' }
}

/** "2 of 4 points", or "2 points" when HMRC gives no threshold. */
export function itsaPointsLine(p: HmrcItsaPenaltiesInfo | null): string | null {
  if (!p) return null
  const points = p.activePoints === 1 ? '1 point' : `${p.activePoints} points`
  return p.threshold === null ? points : `${p.activePoints} of ${p.threshold} points`
}

export function itsaBusinessRows(businesses: HmrcItsaBusinessInfo[]): ItsaBusinessRow[] {
  return businesses.map((business) => ({
    business,
    name: business.tradingName ?? ITSA_BUSINESS_LABEL[business.typeOfBusiness],
    typeLabel: ITSA_BUSINESS_LABEL[business.typeOfBusiness],
    reportingAnnuallyUntil: business.reportingAnnuallyUntil,
    ceased: business.cessationDate !== null
  }))
}

export function itsaObligationRows(obligations: HmrcItsaObligationInfo[], businesses: HmrcItsaBusinessInfo[]): ItsaObligationRow[] {
  const names = new Map(businesses.map((b) => [b.businessId, b.tradingName ?? ITSA_BUSINESS_LABEL[b.typeOfBusiness]]))
  return obligations.map((obligation) => ({
    obligation,
    kindLabel: obligation.kind === 'quarterly' ? 'Quarterly update' : 'Tax return',
    businessName:
      obligation.kind === 'quarterly'
        ? ((obligation.businessId && names.get(obligation.businessId)) ?? (obligation.typeOfBusiness ? ITSA_BUSINESS_LABEL[obligation.typeOfBusiness] : null))
        : null,
    filed: obligation.status === 'fulfilled'
  }))
}

export function useIncomeTax(clientId: number): IncomeTaxState {
  const queryClient = useQueryClient()
  const itsa = useApiQuery('hmrcItsa.client', { clientId })
  const refreshAll = (): void => {
    for (const channel of CLIENT_ITSA_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  }
  useApiEvent('hmrcData.changed', refreshAll)
  useApiEvent('hmrcConnection.changed', refreshAll)

  if (itsa.isPending) return { state: 'loading' }
  if (itsa.isError) return { state: 'error', error: itsa.error, retry: () => void itsa.refetch(), retrying: itsa.isFetching }

  const d = itsa.data
  const mainAgent = d.authorised && d.agentType === 'main'
  const statuses = [statusRow('This tax year', d.taxYear, d.thisYear)]
  if (d.nextYear) statuses.push(statusRow('Next tax year', d.nextYear.taxYear, d.nextYear))
  const obligations = itsaObligationRows(d.obligations, d.businesses)
  return {
    state: 'ready',
    clientId,
    environment: d.environment,
    available: d.available,
    hasNino: d.hasNino,
    authorised: d.authorised,
    agentType: d.agentType,
    mainAgent,
    agentChip: itsaAgentChip(d.authorised, d.agentType),
    asAt: latest([
      d.thisYear?.lastSeenAt,
      d.nextYear?.lastSeenAt,
      ...d.businesses.map((b) => b.lastSeenAt),
      ...d.obligations.map((o) => o.lastSeenAt),
      d.balance?.retrievedAt,
      d.payments?.retrievedAt,
      d.penalties?.lastSeenAt
    ]),
    statuses,
    businesses: itsaBusinessRows(d.businesses),
    quarterlyUpdates: obligations.filter((o) => o.obligation.kind === 'quarterly'),
    taxReturns: obligations.filter((o) => o.obligation.kind === 'tax_return'),
    estimate: mainAgent ? d.estimate : null,
    balance: mainAgent ? d.balance : null,
    payments: mainAgent ? d.payments : null,
    penalties: mainAgent ? d.penalties : null,
    pointsLine: mainAgent ? itsaPointsLine(d.penalties) : null,
    refresh: () => void itsa.refetch(),
    refreshing: itsa.isFetching
  }
}
