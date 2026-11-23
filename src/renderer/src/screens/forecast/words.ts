/**
 * What Forecast shows, as plain functions (no React), so they are tested on
 * their own: the choices in "Whose", the four figures at the top, and the
 * rows of the heat tables.
 */
import type { Forecast, ForecastWhose } from '@shared/contracts/analytics'
import type { PersonRef } from '@shared/contracts/clients'
import type { Role } from '@shared/domain/roles'
import type { HeatRow } from '@renderer/components/charts'
import { formatAmountText } from '@renderer/lib/format'

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0)

/** The choices in "Whose": staff narrow within their own clients; partners and managers pick anyone. */
export function whoseOptions(role: Role | undefined, me: PersonRef | null, people: readonly PersonRef[]): Array<{ value: ForecastWhose; label: string }> {
  if (role === 'staff') {
    return [
      { value: 'everyone', label: 'All my clients' },
      { value: 'mine', label: 'Assigned to me' }
    ]
  }
  const others = people.filter((p) => p.id !== me?.id)
  return [
    { value: 'everyone', label: 'Everyone’s' },
    ...(me ? [{ value: 'mine' as const, label: `Mine (${me.name})` }] : []),
    { value: 'unassigned', label: 'Nobody’s yet' },
    ...others.map((p) => ({ value: `person:${p.id}` as ForecastWhose, label: p.name }))
  ]
}

export interface HeadlineTile {
  key: string
  label: string
  value: string
  /** A money figure, in pence, for the screen to show with `<Amount whole>`; `value` is its text. */
  pence?: number
  detail: string
  tone: 'neutral' | 'danger' | 'warning' | 'success'
}

/** The four figures at the top. */
export function headline(f: Forecast): HeadlineTile[] {
  const w = f.workload
  const ahead = sum(w.byMonth)
  const span = f.months.length === 1 ? 'this month' : `the next ${f.months.length} months`
  return [
    {
      key: 'overdue',
      label: 'Overdue now',
      value: w.overdue.toLocaleString('en-GB'),
      detail: w.overdue ? `The oldest is ${count(w.oldestOverdueDays, 'day')} late.` : 'Nothing is overdue.',
      tone: w.overdue > 0 ? 'danger' : 'success'
    },
    {
      key: 'ahead',
      label: `Due in ${span}`,
      value: ahead.toLocaleString('en-GB'),
      detail: ahead ? `Across ${count(w.byKind.filter((o) => sum(o.byMonth) > 0).length, 'kind')} of work.` : 'No deadlines fall due.',
      tone: 'neutral'
    },
    {
      key: 'busiest',
      label: 'Busiest month',
      value: w.busiest ? w.busiest.label : 'None',
      detail: w.busiest ? `${count(w.busiest.count, 'deadline')} ${w.busiest.count === 1 ? 'falls' : 'fall'} due.` : 'Nothing falls due in these months.',
      tone: 'neutral'
    },
    f.cash.invoices
      ? {
          key: 'owed',
          label: 'Owed to the practice',
          value: formatAmountText(f.cash.owedPence, { whole: true }),
          pence: f.cash.owedPence,
          // Only the overdue part is the warning, not all that is owed.
          detail: f.cash.overduePence ? `${formatAmountText(f.cash.overduePence, { whole: true })} of it is overdue.` : 'Nothing overdue.',
          tone: f.cash.overduePence > 0 ? 'warning' : 'neutral'
        }
      : { key: 'owed', label: 'Owed to the practice', value: 'None recorded', detail: 'No invoices yet.', tone: 'neutral' }
  ]
}

/** Rows for the "what falls due" heat table: every kind of work with a deadline in view. */
export const kindRows = (f: Forecast): HeatRow[] => f.workload.byKind.map((o) => ({ key: o.kind, label: o.label, overdue: o.overdue, byMonth: o.byMonth, total: o.total }))

/** Rows for "who has what": each person, and nobody's last. */
export const personRows = (f: Forecast): HeatRow[] => f.workload.byPerson.map((p) => ({ key: p.person ? `p:${p.person.id}` : 'nobody', label: p.person?.name ?? 'Nobody yet', overdue: p.overdue, byMonth: p.byMonth, total: p.total }))
