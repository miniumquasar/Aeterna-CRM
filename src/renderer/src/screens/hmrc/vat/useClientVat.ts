/**
 * The client file's VAT section, its state and actions (07 §30.2; C9.13):
 * the obligations timeline, the liabilities and the payments HMRC holds, and
 * Pay now. Everything is read from the record (`hmrcVat.client`,
 * `hmrcPay.journeys`), never from HMRC directly; the periods beyond HMRC's
 * latest one come from the client's own VAT return deadlines
 * (`deadlines.forClient`), marked *Projected*. ObligationsView.tsx and
 * LiabilitiesPaymentsView.tsx draw what this returns; they hold no state of
 * their own (CLAUDE.md, State Separation).
 *
 *   const s = useClientVat(clientId)
 *   if (s.state === 'ready') s.payNow(s.liabilities[0])
 *
 * No period key is ever held here: HMRC's periods are named by their dates.
 * Pay now asks main to open HMRC's own payment page in the system browser
 * (main checks the page and never returns its address), then looks at
 * HMRC's status on the schedule main gives, until it is final.
 *
 * The penalties card's summary and HMRC's prompts are worked out here with
 * the pure rules of `@shared/domain/hmrc/hints` (KB §E6), for PenaltiesView.
 * **Prepare VAT return…** (on an open, ended HMRC period, or on the card)
 * records which period the VAT return dialog is open for; ClientHmrcTab.tsx
 * opens the dialog on it and closes it with closeReturn.
 *
 * **Check with HMRC** (`numberCheck`; 07 §25.1 *Check a UK VAT number*,
 * C9.18, P8.48) asks main to check the record's VAT number with HMRC, on the
 * person's action only, optionally *with proof* (HMRC's consultation number,
 * with the practice's own VAT number as requester). Main compares HMRC's name
 * and postcode with the record's and Companies House's and raises the data
 * issue on a mismatch or a number HMRC has no registration for; the answer
 * is kept here for VatNumberCheckView.tsx until the next check.
 *
 * *HMRC, stale* and *No VAT number* (07 §30.2 *States*, OD-48, P8.59h):
 * `stale` says why HMRC no longer updates the client and since when (the
 * day of its last good sync), from main's `feed`; with no usable VAT number
 * **Open the client's record** (`openRecord`) goes to the client file's
 * overview.
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { CivilDate } from '@shared/domain/dates'
import { compareDates, todayInLondon } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import type {
  HmrcEnvironmentName,
  HmrcPaymentJourneyInfo,
  HmrcPaymentStatus,
  HmrcVatLiabilityInfo,
  HmrcVatNumberCheckResult,
  HmrcVatObligationInfo,
  HmrcVatPaymentInfo
} from '@shared/contracts/hmrc'
import type { DeadlineRow } from '@shared/contracts/compliance'
import { vatPenaltiesSummary, vatPrompts } from '@shared/domain/hmrc/hints'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import type { PenaltiesViewProps } from './PenaltiesView'

/** The queries a change to the client's HMRC data refreshes. */
export const CLIENT_VAT_QUERIES = ['hmrcVat.client', 'hmrcPay.journeys'] as const

/** The queries checking the VAT number refreshes: the data issue it raises or resolves. */
export const VAT_CHECK_QUERIES: readonly Channel[] = ['issues.list', 'issues.summary', 'issues.get']

/** Check with HMRC: the record's VAT number checked with HMRC on a person's action. */
export interface VatNumberCheckState {
  /** The record holds a usable VAT number, so it can be checked. */
  canCheck: boolean
  /** Ask HMRC for its proof of the check (a consultation number). */
  withProof: boolean
  setWithProof: (withProof: boolean) => void
  check: () => void
  checking: boolean
  /** HMRC's answer to the latest check made here; null before one. */
  result: HmrcVatNumberCheckResult | null
  /** Why the latest check couldn't be made; null when it was. */
  error: string | null
}

/** Where a period on the timeline comes from: HMRC's obligation, or the rules beyond HMRC's latest period. */
export type VatPeriodSource = 'hmrc' | 'projected'

/** One period of the obligations timeline, by its dates (never a period key). */
export interface VatPeriodRow {
  /** A stable key for the list: `hmrc:{id}` or `projected:{deadline id}`. */
  key: string
  source: VatPeriodSource
  periodStart: CivilDate | null
  periodEnd: CivilDate
  dueDate: CivilDate
  /** Open, or filed (received by HMRC). A projected period is always open. */
  filed: boolean
  /** "Received by HMRC {date}": a filed HMRC period only. */
  receivedOn: CivilDate | null
  /** Open after its due date, or received after it. */
  late: boolean
  /** The period has ended, so its return may be sent. */
  ended: boolean
  /** Since when HMRC has stopped returning it; null while HMRC returns it. */
  goneSince: string | null
  /** HMRC's obligation the row is (null for a projected period). */
  obligationId: number | null
  /** Prepare VAT return… is offered: an open HMRC period that has ended, for a client with a usable VAT number. */
  canPrepare: boolean
}

/** One liability, with what the list says about it. */
export interface VatLiabilityRow {
  liability: HmrcVatLiabilityInfo
  /** Something is still owed on it. */
  owed: boolean
  /** Owed after its due date. */
  overdue: boolean
  /** Pay now may be offered for it. */
  payable: boolean
}

export interface ClientVatReady {
  state: 'ready'
  clientId: number
  environment: HmrcEnvironmentName
  /** "HMRC as at {time}": the latest time anything here was read from HMRC; null when nothing has been. */
  asAt: string | null
  /** The record's VAT number can't be used with HMRC's MTD paths: why not. */
  vatNumberProblem: string | null
  /** *HMRC, stale*: HMRC no longer updates the client (its feed is stopped), why and since when; null while it does. */
  stale: { why: string; since: CivilDate | null } | null
  /** Open the client's record: the client file's overview, where the VAT number is entered. */
  openRecord: () => void
  connected: boolean
  /** Newest period first: projected periods, then HMRC's. */
  periods: VatPeriodRow[]
  /** Newest period first. */
  liabilities: VatLiabilityRow[]
  /** Newest first. */
  payments: HmrcVatPaymentInfo[]
  /** Pay now journeys started from here, newest first. */
  journeys: HmrcPaymentJourneyInfo[]
  /** The button's words: "Open HMRC's payment page (you will be paying)". */
  payNowLabel: string
  /** Pay now can be offered: the record holds a usable VAT number. */
  canPay: boolean
  /** Opens HMRC's payment page, for a liability's outstanding amount or, with none, an amount the payer enters there. */
  payNow: (row: VatLiabilityRow | null) => void
  /** The liability Pay now is starting for (`0` for the general Pay now); null when none is. */
  payingFor: number | null
  /** The journey whose status is being followed after Pay now. */
  followingJourneyId: number | null
  refresh: () => void
  refreshing: boolean
  /** The penalties card, worked out from the record (PenaltiesView). */
  penalties: PenaltiesViewProps
  /** Prepare VAT return… can be offered on the card: the record holds a usable VAT number. */
  canPrepare: boolean
  /** The VAT return dialog is open, for this period (null: the person chooses it there); null when closed. */
  returnFor: { obligationId: number | null } | null
  prepareReturn: (obligationId: number | null) => void
  closeReturn: () => void
  /** Check with HMRC, drawn by VatNumberCheckView. */
  numberCheck: VatNumberCheckState
}

export type ClientVatState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | ClientVatReady

const FINAL: ReadonlySet<HmrcPaymentStatus> = new Set(['Completed', 'Failed'])

const latest = (values: Array<string | null | undefined>): string | null => values.reduce<string | null>((best, v) => (v && (!best || v > best) ? v : best), null)

/** HMRC's obligation as a timeline row. */
function hmrcPeriod(o: HmrcVatObligationInfo): VatPeriodRow {
  return {
    key: `hmrc:${o.id}`,
    source: 'hmrc',
    periodStart: o.periodStart,
    periodEnd: o.periodEnd,
    dueDate: o.dueDate,
    filed: o.status === 'fulfilled',
    receivedOn: o.status === 'fulfilled' ? o.receivedOn : null,
    late: o.late,
    ended: o.ended,
    goneSince: o.goneSince,
    obligationId: o.id,
    canPrepare: o.status === 'open' && o.ended
  }
}

/**
 * The obligations timeline: HMRC's periods, and beyond the latest period end
 * HMRC holds (its horizon), the client's open VAT return deadlines the rules
 * project. With no period from HMRC there is no horizon, so nothing is
 * marked projected.
 */
export function vatPeriods(obligations: HmrcVatObligationInfo[], deadlines: DeadlineRow[], today: CivilDate): VatPeriodRow[] {
  const confirmed = obligations.map(hmrcPeriod)
  const horizon = obligations.reduce<CivilDate | null>((h, o) => (h === null || compareDates(o.periodEnd, h) > 0 ? o.periodEnd : h), null)
  const projected: VatPeriodRow[] =
    horizon === null
      ? []
      : deadlines
          .filter((d) => d.kind === 'vat_return' && d.status === 'open' && compareDates(d.periodEnd, horizon) > 0)
          .map((d) => ({
            key: `projected:${d.id}`,
            source: 'projected' as const,
            periodStart: d.periodStart,
            periodEnd: d.periodEnd,
            dueDate: d.dueDate,
            filed: false,
            receivedOn: null,
            late: compareDates(d.dueDate, today) < 0,
            ended: compareDates(d.periodEnd, today) < 0,
            goneSince: null,
            obligationId: null,
            canPrepare: false
          }))
  return [...projected, ...confirmed].sort((a, b) => compareDates(b.periodEnd, a.periodEnd))
}

/** The liabilities, each with whether it is owed, overdue and payable. */
export function vatLiabilityRows(liabilities: HmrcVatLiabilityInfo[], today: CivilDate, canPay: boolean): VatLiabilityRow[] {
  return liabilities.map((liability) => {
    const owed = (liability.outstandingPence ?? 0) > 0
    return {
      liability,
      owed,
      overdue: owed && liability.dueDate !== null && compareDates(liability.dueDate, today) < 0,
      payable: canPay && owed
    }
  })
}

export function useClientVat(clientId: number): ClientVatState {
  const queryClient = useQueryClient()
  const vat = useApiQuery('hmrcVat.client', { clientId })
  const pay = useApiQuery('hmrcPay.journeys', { clientId })
  // The projected periods only: if the deadlines can't be read, the section still shows HMRC's.
  const deadlines = useApiQuery('deadlines.forClient', { clientId })
  const refreshAll = (): void => {
    for (const channel of CLIENT_VAT_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  }
  useApiEvent('hmrcData.changed', refreshAll)
  useApiEvent('hmrcConnection.changed', refreshAll)
  const startMutation = useApiMutation('hmrcPay.start', { invalidates: ['hmrcPay.journeys'] })
  const checkMutation = useApiMutation('hmrcPay.check', { invalidates: ['hmrcPay.journeys'] })
  const numberMutation = useApiMutation('hmrcVat.checkNumber', { invalidates: VAT_CHECK_QUERIES })
  const [withProof, setWithProof] = useState(false)
  const [numberResult, setNumberResult] = useState<HmrcVatNumberCheckResult | null>(null)
  const [numberError, setNumberError] = useState<string | null>(null)
  const [payingFor, setPayingFor] = useState<number | null>(null)
  const [followingJourneyId, setFollowingJourneyId] = useState<number | null>(null)
  const [returnFor, setReturnFor] = useState<{ obligationId: number | null } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  if (vat.isPending || pay.isPending) return { state: 'loading' }
  if (vat.isError || pay.isError) {
    const failed = vat.isError ? vat : pay
    return {
      state: 'error',
      error: failed.error,
      retry: () => {
        void vat.refetch()
        void pay.refetch()
      },
      retrying: vat.isFetching || pay.isFetching
    }
  }

  const v = vat.data
  const p = pay.data
  const today = deadlines.data?.today ?? todayInLondon()
  const canPay = v.vatNumber.usable
  const canPrepare = v.vatNumber.usable

  /** Looks at HMRC's status on main's schedule until it is final, or the schedule runs out. */
  const follow = (journeyId: number, schedule: readonly number[], step = 0): void => {
    if (timer.current) clearTimeout(timer.current)
    const wait = schedule[step]
    if (wait === undefined) {
      setFollowingJourneyId(null)
      return
    }
    setFollowingJourneyId(journeyId)
    timer.current = setTimeout(() => {
      void (async () => {
        try {
          const r = await checkMutation.mutateAsync({ id: journeyId })
          if (!mounted.current) return
          if (!r.heldByHmrc || FINAL.has(r.journey.status)) {
            setFollowingJourneyId(null)
            if (r.changed && r.journey.status === 'Completed') toast.success('Payment made at HMRC', { description: 'HMRC says the payment was completed.' })
            else if (r.changed && r.journey.status === 'Failed') toast.error('The payment didn’t go through', { description: 'HMRC says the payment failed. Nothing was taken; Pay now can be tried again.' })
            return
          }
        } catch {
          if (!mounted.current) return
        }
        follow(journeyId, schedule, step + 1)
      })()
    }, wait)
  }

  const payNow = async (row: VatLiabilityRow | null): Promise<void> => {
    setPayingFor(row?.liability.id ?? 0)
    try {
      const r = await startMutation.mutateAsync({ clientId, regime: 'Vat', vatLiabilityId: row?.liability.id ?? null })
      if (r.opened) {
        toast.success('HMRC’s payment page is open', { description: r.message })
        follow(r.journey.id, p.pollScheduleMs)
      } else {
        toast.error('HMRC’s payment page wasn’t opened', { description: r.message })
      }
    } catch (err) {
      toast.error('Pay now couldn’t be started', { description: errorMessage(err) })
    } finally {
      if (mounted.current) setPayingFor(null)
    }
  }

  const checkNumber = async (): Promise<void> => {
    setNumberError(null)
    try {
      const r = await numberMutation.mutateAsync({ clientId, withProof })
      if (mounted.current) setNumberResult(r)
    } catch (err) {
      if (mounted.current) setNumberError(errorMessage(err))
    }
  }

  return {
    state: 'ready',
    clientId,
    environment: v.environment,
    asAt: latest([...v.obligations.map((o) => o.lastSeenAt), ...v.liabilities.map((l) => l.lastSeenAt), ...v.payments.map((x) => x.lastSeenAt)]),
    vatNumberProblem: v.vatNumber.usable ? null : v.vatNumber.problem,
    stale: v.feed.stopped ? { why: v.feed.why ?? 'HMRC is no longer updating this client.', since: v.feed.since } : null,
    openRecord: () => navigate('clientFile', { clientId }),
    connected: v.connected,
    periods: vatPeriods(v.obligations, deadlines.data?.open ?? [], today).map((row) => (row.canPrepare && !canPrepare ? { ...row, canPrepare: false } : row)),
    liabilities: vatLiabilityRows(v.liabilities, today, canPay),
    payments: v.payments,
    journeys: p.journeys,
    payNowLabel: p.payNowLabel,
    canPay,
    payNow: (row) => void payNow(row),
    payingFor,
    followingJourneyId,
    refresh: () => {
      void vat.refetch()
      void pay.refetch()
      void deadlines.refetch()
    },
    refreshing: vat.isFetching || pay.isFetching,
    penalties: {
      state: 'ready',
      summary: vatPenaltiesSummary(v.penalties),
      prompts: vatPrompts({ obligations: v.obligations, liabilities: v.liabilities, penalties: v.penalties, today }),
      asAt: v.penalties?.lastSeenAt ?? null
    },
    canPrepare,
    returnFor,
    prepareReturn: (obligationId) => {
      if (canPrepare) setReturnFor({ obligationId })
    },
    closeReturn: () => setReturnFor(null),
    numberCheck: {
      canCheck: v.vatNumber.usable,
      withProof,
      setWithProof,
      check: () => void checkNumber(),
      checking: numberMutation.isPending,
      result: numberResult,
      error: numberError
    }
  }
}
