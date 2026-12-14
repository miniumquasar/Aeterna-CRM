/**
 * Forecast: state and actions for ForecastScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the analytics domain.
 *
 * The channel, read once: `forecast.get` for whose work and how many months
 * are chosen (Everyone's and 12 months at first), the last figures kept while
 * new ones load, so the screen dims them rather than jumping. The screen
 * writes nothing, so nothing invalidates.
 *
 * Also here: the choices in "Whose" (staff narrow within their own clients;
 * partners and managers pick anyone the forecast names), the figures each
 * card draws, worked out once from the forecast, and where each card's
 * button goes.
 *
 *   const s = useForecastScreen()
 *   <ForecastScreenView {...s} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { Forecast, ForecastMonths, ForecastNoteCode, ForecastWhose } from '@shared/contracts/analytics'
import type { ColumnDatum, HeatRow } from '@renderer/components/charts'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { headline, kindRows, personRows, sum, whoseOptions, type HeadlineTile } from './words'

/** The forecast couldn't be worked out, with its error and a way to ask again. */
export interface ForecastProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** The figures each card draws, worked out once from the forecast as last read. */
export interface ForecastFigures {
  forecast: Forecast
  /** The four figures at the top. */
  headline: HeadlineTile[]
  /** Open deadlines falling due in the months shown; those already overdue are counted at the top, not here. */
  deadlinesAhead: number
  deadlinesByMonth: ColumnDatum[]
  /** "What falls due, by kind of work": every kind with a deadline in view. */
  kinds: HeatRow[]
  /** "Who has what": each person, and nobody's last. */
  people: HeatRow[]
  /** At least one deadline in view is with a named person, so "Who has what" has a table to show. */
  named: boolean
  /** Open tasks due this month. */
  tasksThisMonth: number
  /** Open tasks due after this month, within the months shown. */
  tasksLater: number
  /** Billing the recorded fees come to over the months shown. */
  feesAhead: number
  feesByMonth: ColumnDatum[]
  /** Money received in each of the past months, oldest first. */
  received: ColumnDatum[]
  /** What open invoices still owe, by the month it falls due. */
  due: ColumnDatum[]
  /** The top of both money charts: they are read side by side, so they share one scale. */
  cashTop: number
  /** Main's words for a gap in the records, when it gave them. */
  note: (code: ForecastNoteCode) => string | null
}

/** Where each card's button goes. */
export interface ForecastLinks {
  deadlines: () => void
  clients: () => void
  tasks: () => void
  wip: () => void
  billing: () => void
  /** Billing, on what is owed. */
  billingOwed: () => void
}

export interface ForecastScreenState {
  whose: ForecastWhose
  setWhose: (whose: ForecastWhose) => void
  /** The choices in "Whose" for the person signed in. */
  whoseOptions: Array<{ value: ForecastWhose; label: string }>
  months: ForecastMonths
  setMonths: (months: ForecastMonths) => void
  /** The figures as last read, or null before the first answer. */
  figures: ForecastFigures | null
  /** The forecast couldn't be worked out and there are no figures to show. */
  problem: ForecastProblem | null
  /** New figures are loading for a changed choice; the old ones stay, dimmed. */
  refreshing: boolean
  open: ForecastLinks
}

const OPEN: ForecastLinks = {
  deadlines: () => navigate('deadlines'),
  clients: () => navigate('clients'),
  tasks: () => navigate('tasks'),
  wip: () => navigate('wip'),
  billing: () => navigate('billing'),
  billingOwed: () => navigate('billing', { tab: 'owed' })
}

/** The figures each card draws, from the forecast. */
function figuresOf(f: Forecast): ForecastFigures {
  const w = f.workload
  const monthData = (values: readonly number[]): ColumnDatum[] => f.months.map((m, i) => ({ key: m.key, label: m.label, value: values[i] ?? 0 }))
  const received = f.cash.received.map((r) => ({ key: r.key, label: r.label, value: r.pence }))
  const due = monthData(f.cash.expectedByMonth)
  const tasksThisMonth = w.tasks.byMonth[0] ?? 0
  return {
    forecast: f,
    headline: headline(f),
    deadlinesAhead: sum(w.byMonth),
    deadlinesByMonth: monthData(w.byMonth),
    kinds: kindRows(f),
    people: personRows(f),
    named: w.byPerson.some((p) => p.person !== null),
    tasksThisMonth,
    tasksLater: sum(w.tasks.byMonth) - tasksThisMonth,
    feesAhead: sum(f.fees.byMonth),
    feesByMonth: monthData(f.fees.byMonth),
    received,
    due,
    cashTop: Math.max(100, ...received.map((r) => r.value), ...due.map((d) => d.value)),
    note: (code) => f.notes.find((n) => n.code === code)?.text ?? null
  }
}

export function useForecastScreen(): ForecastScreenState {
  const actor = useActor()
  const [whose, setWhose] = useState<ForecastWhose>('everyone')
  const [months, setMonths] = useState<ForecastMonths>(12)
  const query = useApiQuery('forecast.get', { whose, months }, { placeholderData: keepPreviousData })
  const f = query.data

  return {
    whose,
    setWhose,
    whoseOptions: whoseOptions(actor?.role, actor ? { id: actor.id, name: actor.name } : null, f?.people ?? []),
    months,
    setMonths,
    figures: f ? figuresOf(f) : null,
    problem: query.isError && !f ? { error: query.error, retry: () => void query.refetch(), retrying: query.isFetching } : null,
    refreshing: query.isFetching && query.isPlaceholderData,
    open: OPEN
  }
}
