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
 * Before HMRC's record feeds the client's Income Tax deadlines, a manager or
 * partner confirms once that the person HMRC returns is this client (OD-74
 * (b); 07 §27.1, §30.2): `identity` is `hmrcSync.identity` for `MTD-IT`,
 * HMRC's businesses beside the record's income sources with main's warning,
 * possible matches and recommended action, and **This is the client** sends
 * back the key of the list shown (`hmrcSync.confirmIdentity`). It is asked
 * only of an authorised client with a NINO; main decides who may confirm,
 * and its refusal (a role, a list that has changed) is a toast with its
 * sentence, after which the list is read again.
 *
 * Each business carries HMRC's year-to-date figures for this tax year when
 * the record holds them (OD-73 (a); 07 §30.2), for a supporting agent too:
 * income, expenses and the profit or loss, in pence, with HMRC's as-at and
 * in-year wording. A loss is HMRC's loss figure, never a negative profit.
 *
 *   const s = useIncomeTax(clientId)
 *   if (s.state === 'ready' && s.mainAgent) s.estimate?.disclaimer
 */
import { useQueryClient } from '@tanstack/react-query'
import type { CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import type {
  HmrcAgentType,
  HmrcClientIdentity,
  HmrcEnvironmentName,
  HmrcItsaBalanceInfo,
  HmrcItsaBusinessInfo,
  HmrcItsaBusinessType,
  HmrcItsaEstimateInfo,
  HmrcItsaObligationInfo,
  HmrcItsaPaymentsInfo,
  HmrcItsaPenaltiesInfo,
  HmrcItsaStatusInfo,
  HmrcItsaStatusName,
  HmrcItsaYearToDateInfo
} from '@shared/contracts/hmrc'
import type { Tone } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** The queries a change to the client's HMRC data refreshes. */
export const CLIENT_ITSA_QUERIES = ['hmrcItsa.client', 'hmrcSync.identity'] as const

/** What a confirmed Income Tax identity can change: the section, and the deadlines HMRC's record now feeds. */
export const ITSA_CONFIRMED_QUERIES: readonly Channel[] = [...CLIENT_ITSA_QUERIES, 'deadlines.forClient', 'deadlines.list', 'deadlines.summary']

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

/** A business's year-to-date figures from HMRC, ready to draw; every amount in pence and never negative. */
export interface ItsaYearToDateRow {
  taxYear: string
  /** Null when HMRC gave none. */
  incomePence: number | null
  /** Null when HMRC gave none. */
  expensesPence: number | null
  /** 'Profit' or 'Loss', with the amount under it. */
  resultLabel: 'Profit' | 'Loss'
  resultPence: number
  /** 'Taxable profit' or 'Taxable loss', after HMRC's additions and deductions. */
  taxableLabel: 'Taxable profit' | 'Taxable loss'
  taxablePence: number
  /** "HMRC as at {time}". */
  asAt: string
  /** HMRC's in-year wording, as main sent it. */
  disclaimer: string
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
  /** This tax year's figures so far; null while the record holds none from HMRC ("No figures from HMRC yet"). */
  yearToDate: ItsaYearToDateRow | null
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

/** The identity confirmation, read: what main sent, and the two things a person can do with it. */
export interface ItsaIdentityReady {
  state: 'ready'
  /** `hmrcSync.identity` for `MTD-IT`, as main sent it: never a NINO or an HMRC business id. */
  identity: HmrcClientIdentity
  /** While the confirmation is being saved. */
  confirming: boolean
  /** Confirms the person HMRC returns is this client, for the list shown. */
  onConfirm: () => void
  /** Opens the file of another client on the same National Insurance number. */
  onOpenClient: (clientId: number) => void
}

export type ItsaIdentityState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | ItsaIdentityReady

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
  /** The one-time identity confirmation (OD-74 (b)); null where none is asked: not open here, no NINO, or not authorised. */
  identity: ItsaIdentityState | null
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

/** HMRC's year-to-date summary as a profit or a loss: the loss figure when HMRC gives one, the profit otherwise. */
export function itsaYearToDateRow(y: HmrcItsaYearToDateInfo | undefined): ItsaYearToDateRow | null {
  if (!y) return null
  const loss = y.netLossPence > 0
  const taxableLoss = y.taxableLossPence > 0
  return {
    taxYear: y.taxYear,
    incomePence: y.incomePence,
    expensesPence: y.expensesPence,
    resultLabel: loss ? 'Loss' : 'Profit',
    resultPence: loss ? y.netLossPence : y.netProfitPence,
    taxableLabel: taxableLoss ? 'Taxable loss' : 'Taxable profit',
    taxablePence: taxableLoss ? y.taxableLossPence : y.taxableProfitPence,
    asAt: y.asAt,
    disclaimer: y.disclaimer
  }
}

export function itsaBusinessRows(businesses: HmrcItsaBusinessInfo[]): ItsaBusinessRow[] {
  return businesses.map((business) => ({
    business,
    name: business.tradingName ?? ITSA_BUSINESS_LABEL[business.typeOfBusiness],
    typeLabel: ITSA_BUSINESS_LABEL[business.typeOfBusiness],
    reportingAnnuallyUntil: business.reportingAnnuallyUntil,
    ceased: business.cessationDate !== null,
    yearToDate: itsaYearToDateRow(business.yearToDate)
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
  // Asked only where there is a person to confirm: an authorised client with a NINO, in a copy where Income Tax is open.
  const asked = itsa.data !== undefined && itsa.data.available && itsa.data.hasNino && itsa.data.authorised
  const identity = useApiQuery('hmrcSync.identity', { clientId, service: 'MTD-IT' }, { enabled: asked })
  const confirmMutation = useApiMutation('hmrcSync.confirmIdentity', { invalidates: ITSA_CONFIRMED_QUERIES })
  const refreshAll = (): void => {
    for (const channel of CLIENT_ITSA_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  }
  useApiEvent('hmrcData.changed', refreshAll)
  useApiEvent('hmrcConnection.changed', refreshAll)

  // Sent with the key of the list the person was shown; main refuses it once HMRC's list or the record has changed.
  const confirm = async (shown: HmrcClientIdentity): Promise<void> => {
    if (!shown.itsa) return
    try {
      await confirmMutation.mutateAsync({ clientId, service: 'MTD-IT', listKey: shown.itsa.listKey })
      toast.success('Confirmed as this client', { description: 'HMRC’s record can now update the client’s Income Tax deadlines.' })
    } catch (err) {
      toast.error('The person couldn’t be confirmed', { description: errorMessage(err) })
      void identity.refetch()
    }
  }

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
      ...d.businesses.map((b) => b.yearToDate?.asAt),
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
    identity: !asked
      ? null
      : identity.isPending
        ? { state: 'loading' }
        : identity.isError
          ? { state: 'error', error: identity.error, retry: () => void identity.refetch(), retrying: identity.isFetching }
          : {
              state: 'ready',
              identity: identity.data,
              confirming: confirmMutation.isPending,
              onConfirm: () => void confirm(identity.data),
              onOpenClient: (id) => navigate('clientFile', { clientId: id })
            },
    refresh: () => void itsa.refetch(),
    refreshing: itsa.isFetching
  }
}
