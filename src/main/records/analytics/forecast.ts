/**
 * Forecast: the months ahead, from the practice's own records.
 *
 *   workload   open deadlines by the month they fall due — the same list Home
 *              and Compliance → Deadlines use — by kind of work and by person,
 *              with the overdue ones kept apart; open tasks by month; work in
 *              progress not yet billed, by the person who did it.
 *   fees       what the practice expects to bill: each active service's fee
 *              by how often it is billed (weekly, monthly, quarterly, yearly,
 *              one-off), from its start date; a client's own fee when its
 *              services have no fees. A fee with no start date is spread
 *              evenly over the year. Nothing is placed after a service's
 *              end date. A one-off fee with no date can't be placed and is
 *              counted instead.
 *   cash       what is owed now (worked out exactly as Billing does), what
 *              falls due in each month ahead, and what was received in each
 *              month before.
 *
 * Money is whole pence throughout: a yearly fee spread over months is shared
 * out so the twelve months add up to the fee exactly. Staff see their own
 * clients. "Whose" narrows everything to one person's work, nobody's yet,
 * or your own: deadlines and tasks by whom they're assigned to, work in
 * progress by who did it, fees and money by the client's person.
 */
import { FORECAST_MONTH_CHOICES, type Forecast, type ForecastKindRow, type ForecastMonth, type ForecastMonths, type ForecastPersonRow, type ForecastQuery, type ForecastWhose, type ForecastWipPerson } from '@shared/contracts/analytics'
import { annualPence, type PersonRef, type ServiceFrequency } from '@shared/contracts/clients'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { liveClientsSql } from '@shared/domain/client-status'
import { MONTHS_SHORT, todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { record } from '../../ipc/input'
import { activePeople } from '../../auth'
import { openDeadlines } from '../compliance'
import { allClientReceivables, invoiceOwed, openTasks, unbilledWip } from '../work'

/** A month as a single number (year × 12 + month from 0), so months can be counted and stepped. */
export const monthIndex = (iso: string): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1

const monthOf = (index: number): ForecastMonth => {
  const y = Math.floor(index / 12)
  const m = index - y * 12
  return { key: `${y}-${String(m + 1).padStart(2, '0')}`, label: `${MONTHS_SHORT[m]} ${y}` }
}

/** `count` months from `first` (a month index). */
export const monthsFrom = (first: number, count: number): ForecastMonth[] => Array.from({ length: count }, (_, i) => monthOf(first + i))

/** Days from `from` to the last day of the month `index` (both calendar dates). */
const daysToEndOf = (from: CivilDate, index: number): number => {
  const y = Math.floor(index / 12)
  const m = index - y * 12
  const last = Date.UTC(y, m + 1, 0)
  return Math.round((last - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** A yearly amount's share for one calendar month (0–11): the twelve shares add up to the amount exactly. */
export const monthlyShare = (yearly: number, calendarMonth: number): number => Math.floor(yearly / 12) + (calendarMonth < yearly % 12 ? 1 : 0)

interface Query {
  whose: ForecastWhose
  months: ForecastMonths
}

export function readForecastQuery(req: unknown): Query {
  const body = req === undefined || req === null ? {} : record(req)
  const months = body.months === undefined || body.months === null ? 12 : body.months
  if (typeof months !== 'number' || !(FORECAST_MONTH_CHOICES as readonly number[]).includes(months)) throw new UserFacingError('invalid', 'Choose 3, 6 or 12 months ahead.', 'months')
  const whose = body.whose === undefined || body.whose === null ? 'everyone' : body.whose
  const ok = typeof whose === 'string' && (whose === 'everyone' || whose === 'mine' || whose === 'unassigned' || /^person:[1-9]\d{0,9}$/.test(whose))
  if (!ok) throw new UserFacingError('invalid', 'Choose whose work to show.', 'whose')
  return { whose: whose as ForecastWhose, months: months as ForecastMonths }
}

/** Whether a person (on a deadline, task, entry or client) is in the chosen "Whose". */
function matcher(whose: ForecastWhose, actor: Actor): (personId: number | null) => boolean {
  if (whose === 'everyone') return () => true
  if (whose === 'unassigned') return (id) => id === null
  const wanted = whose === 'mine' ? actor.id : Number(whose.slice('person:'.length))
  return (id) => id === wanted
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0)

interface ServiceRow {
  client_id: number
  frequency: ServiceFrequency
  fee_pence: number
  starts_on: CivilDate | null
  ends_on: CivilDate | null
}

export function forecast(db: Db, actor: Actor, req: ForecastQuery | undefined, now: Date = new Date()): Forecast {
  const q = readForecastQuery(req)
  const today = todayInLondon(now)
  const staff = !seesAllClients(actor)
  const mine = matcher(q.whose, actor)
  const first = monthIndex(today)
  const months = monthsFrom(first, q.months)
  const last = first + q.months - 1
  const slot = (iso: string): number => monthIndex(iso) - first
  const zeros = (): number[] => new Array<number>(q.months).fill(0)
  const personKey = (p: PersonRef | null): string => (p ? `p:${p.id}` : 'nobody')

  // ── Workload: deadlines ─────────────────────────────────────────────────────
  const deadlines = openDeadlines(db, actor, { includeOverdue: true, withinDays: Math.min(3650, Math.max(0, daysToEndOf(today, last))), now })
  const byMonth = zeros()
  const kinds = new Map<DeadlineKind, { overdue: number; byMonth: number[] }>()
  const persons = new Map<string, { person: PersonRef | null; overdue: number; byMonth: number[] }>()
  let overdue = 0
  let oldest = 0
  let nobodys = 0
  let shown = 0
  for (const d of deadlines) {
    if (!mine(d.assignee?.id ?? null)) continue
    const i = d.daysLeft < 0 ? -1 : slot(d.dueDate)
    if (i >= q.months) continue
    shown += 1
    if (!d.assignee) nobodys += 1
    const k = kinds.get(d.kind) ?? { overdue: 0, byMonth: zeros() }
    const pk = personKey(d.assignee)
    const p = persons.get(pk) ?? { person: d.assignee, overdue: 0, byMonth: zeros() }
    if (i < 0) {
      overdue += 1
      oldest = Math.max(oldest, -d.daysLeft)
      k.overdue += 1
      p.overdue += 1
    } else {
      byMonth[i] += 1
      k.byMonth[i] += 1
      p.byMonth[i] += 1
    }
    kinds.set(d.kind, k)
    persons.set(pk, p)
  }
  const total = (x: { overdue: number; byMonth: number[] }): number => x.overdue + sum(x.byMonth)
  const byKind: ForecastKindRow[] = [...kinds.entries()]
    .map(([kind, v]) => ({ kind, label: DEADLINE_KIND_INFO[kind].label, overdue: v.overdue, byMonth: v.byMonth, total: total(v) }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'en-GB'))
  const byPerson: ForecastPersonRow[] = [...persons.values()]
    .map((v) => ({ person: v.person, overdue: v.overdue, byMonth: v.byMonth, total: total(v) }))
    .sort((a, b) => (a.person === null ? 1 : 0) - (b.person === null ? 1 : 0) || b.total - a.total || (a.person?.name ?? '').localeCompare(b.person?.name ?? '', 'en-GB'))
  const peak = byMonth.reduce((best, n, i) => (n > byMonth[best] ? i : best), 0)
  const busiest = byMonth[peak] > 0 ? { key: months[peak].key, label: months[peak].label, count: byMonth[peak] } : null

  // ── Workload: tasks ─────────────────────────────────────────────────────────
  const tasks = { open: 0, overdue: 0, byMonth: zeros(), undated: 0 }
  for (const t of openTasks(db, actor, { now })) {
    if (!mine(t.assignee?.id ?? null)) continue
    tasks.open += 1
    if (!t.dueDate || t.daysLeft === null) tasks.undated += 1
    else if (t.daysLeft < 0) tasks.overdue += 1
    else {
      const i = slot(t.dueDate)
      if (i < q.months) tasks.byMonth[i] += 1
    }
  }

  // ── Workload: work in progress not yet billed ───────────────────────────────
  const wipScope = clientScopeSql(actor, 'c')
  const wipPeople = new Map<string, ForecastWipPerson>()
  for (const w of db
    .prepare(
      `SELECT w.person_id, u.name AS person_name, count(*) AS entries, coalesce(sum(w.value_pence), 0) AS pence, min(w.entry_date) AS oldest
         FROM wip_entries w JOIN clients c ON c.id = w.client_id LEFT JOIN users u ON u.id = w.person_id
        WHERE w.invoice_id IS NULL AND w.billable = 1 AND ${wipScope.sql}
        GROUP BY w.person_id, u.name`
    )
    .all(...wipScope.params) as Array<{ person_id: number | null; person_name: string | null; entries: number; pence: number; oldest: CivilDate | null }>) {
    if (!mine(w.person_id)) continue
    const person = w.person_id !== null && w.person_name !== null ? { id: w.person_id, name: w.person_name } : null
    wipPeople.set(personKey(person), { person, entries: w.entries, pence: w.pence, oldest: w.oldest })
  }
  const wipByPerson = [...wipPeople.values()].sort((a, b) => (a.person === null ? 1 : 0) - (b.person === null ? 1 : 0) || b.pence - a.pence || (a.person?.name ?? '').localeCompare(b.person?.name ?? '', 'en-GB'))
  const wipAll = unbilledWip(db, actor)
  const wip =
    q.whose === 'everyone'
      ? { unbilledPence: wipAll.unbilledPence, entries: wipAll.unbilledEntries, clients: wipAll.clients, oldest: wipAll.oldestUnbilled, byPerson: wipByPerson }
      : {
          unbilledPence: sum(wipByPerson.map((p) => p.pence)),
          entries: sum(wipByPerson.map((p) => p.entries)),
          clients: wipByPerson.length ? wipClientCount(db, actor, q.whose) : 0,
          oldest: wipByPerson.map((p) => p.oldest).filter((d): d is CivilDate => !!d).sort()[0] ?? null,
          byPerson: wipByPerson
        }

  // ── Fees ────────────────────────────────────────────────────────────────────
  const clientScope = clientScopeSql(actor, 'c')
  const clients = (db.prepare(`SELECT c.id, c.assigned_to, c.fee_pence FROM clients c WHERE ${liveClientsSql('c')} AND ${clientScope.sql}`).all(...clientScope.params) as Array<{ id: number; assigned_to: number | null; fee_pence: number | null }>).filter((c) => mine(c.assigned_to))
  const inScope = new Set(clients.map((c) => c.id))
  const fees = { annualPence: 0, byMonth: zeros(), oneOffPence: 0, clientsWithFees: 0, clientsWithout: 0, spreadEvenly: 0, unscheduled: 0 }
  /** Whether month `i` of those shown is on or before the service's end date (if it has one). */
  const inRange = (i: number, s: ServiceRow): boolean => {
    const m = first + i
    if (s.ends_on && monthIndex(s.ends_on) < m) return false
    return true
  }
  /** A yearly amount shared over the months shown; for a service, only up to its end date. */
  const spread = (yearly: number, s?: ServiceRow): void => {
    for (let i = 0; i < q.months; i++) if (!s || inRange(i, s)) fees.byMonth[i] += monthlyShare(yearly, (first + i) % 12)
  }
  /** A fee every `step` months from its start date's month (carried forward in the same rhythm when that is past). */
  const every = (s: ServiceRow, step: number): void => {
    if (!s.starts_on) {
      spread(s.fee_pence * (12 / step), s)
      fees.spreadEvenly += 1
      return
    }
    const d = monthIndex(s.starts_on)
    for (let i = 0; i < q.months; i++) {
      const t = first + i
      if (t >= d && (t - d) % step === 0 && inRange(i, s)) fees.byMonth[i] += s.fee_pence
    }
  }
  const services = inScope.size
    ? (db
        .prepare(`SELECT client_id, frequency, fee_pence, starts_on, ends_on FROM client_services WHERE active = 1 AND fee_pence > 0 AND client_id IN (SELECT value FROM json_each(?)) AND (ends_on IS NULL OR ends_on >= ?)`)
        .all(JSON.stringify([...inScope]), today) as ServiceRow[])
    : []
  const withServiceFees = new Set<number>()
  for (const s of services) {
    withServiceFees.add(s.client_id)
    const yearly = annualPence(s.fee_pence, s.frequency) ?? 0
    if (s.frequency === 'one_off') {
      // Billed once: in the month of its date, if that is one of the months shown.
      if (!s.starts_on) fees.unscheduled += 1
      else {
        const i = slot(s.starts_on)
        if (i >= 0 && i < q.months) {
          fees.byMonth[i] += s.fee_pence
          fees.oneOffPence += s.fee_pence
        }
      }
      continue
    }
    fees.annualPence += yearly
    if (s.frequency === 'weekly') {
      // Fifty-two a year, shared out over the months: no month is sold short.
      spread(yearly, s)
    } else if (s.frequency === 'monthly') {
      if (!s.starts_on) for (let i = 0; i < q.months; i++) { if (inRange(i, s)) fees.byMonth[i] += s.fee_pence }
      else every(s, 1)
    } else if (s.frequency === 'quarterly') every(s, 3)
    else every(s, 12)
  }
  for (const c of clients) {
    const own = c.fee_pence
    const hasServiceFee = withServiceFees.has(c.id)
    if (!hasServiceFee && typeof own === 'number' && own > 0) {
      fees.annualPence += own
      spread(own)
      fees.spreadEvenly += 1
    }
    if (hasServiceFee || (typeof own === 'number' && own > 0)) fees.clientsWithFees += 1
    else fees.clientsWithout += 1
  }

  // ── Cash ────────────────────────────────────────────────────────────────────
  const personOf = new Map<number, number | null>()
  for (const c of db.prepare(`SELECT c.id, c.assigned_to FROM clients c WHERE ${clientScope.sql}`).all(...clientScope.params) as Array<{ id: number; assigned_to: number | null }>) personOf.set(c.id, c.assigned_to)
  const clientMine = (id: number): boolean => personOf.has(id) && mine(personOf.get(id) ?? null)
  const cash: Forecast['cash'] = { owedPence: 0, overduePence: 0, creditPence: 0, expectedByMonth: zeros(), undatedPence: 0, received: [], invoices: 0 }
  for (const a of allClientReceivables(db, actor, now)) {
    if (!clientMine(a.client.id)) continue
    cash.owedPence += a.owedPence
    cash.overduePence += a.overduePence
    cash.creditPence += a.creditPence
  }
  const owed = invoiceOwed(db, actor, null, now)
  for (const inv of db
    .prepare(`SELECT i.id, i.client_id, i.due_date FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.kind = 'invoice' AND i.status <> 'draft' AND ${clientScope.sql}`)
    .all(...clientScope.params) as Array<{ id: number; client_id: number; due_date: CivilDate | null }>) {
    if (!clientMine(inv.client_id)) continue
    cash.invoices += 1
    const left = owed.get(inv.id) ?? 0
    if (left <= 0) continue
    if (!inv.due_date) cash.undatedPence += left
    else if (inv.due_date >= today) {
      const i = slot(inv.due_date)
      if (i < q.months) cash.expectedByMonth[i] += left
    }
    // Overdue invoices are in overduePence above, not in a month ahead.
  }
  const back = monthsFrom(first - q.months + 1, q.months)
  const received = new Map(back.map((m) => [m.key, 0]))
  for (const r of db
    .prepare(`SELECT r.client_id, r.received_on, r.amount_pence FROM receipts r JOIN clients c ON c.id = r.client_id WHERE r.received_on >= ? AND ${clientScope.sql}`)
    .all(`${back[0].key}-01`, ...clientScope.params) as Array<{ client_id: number; received_on: CivilDate; amount_pence: number }>) {
    if (!clientMine(r.client_id)) continue
    const key = r.received_on.slice(0, 7)
    if (received.has(key)) received.set(key, (received.get(key) ?? 0) + r.amount_pence)
  }
  cash.received = back.map((m) => ({ ...m, pence: received.get(m.key) ?? 0 }))

  // ── Who can be shown, and what limits the forecast ──────────────────────────
  const people: PersonRef[] = staff ? [] : activePeople(db).map((p) => ({ id: p.id, name: p.name }))

  const notes: Forecast['notes'] = []
  if (!staff && q.whose === 'everyone' && nobodys > 0) {
    const assign = 'Assign clients to people (Clients: tick them, then Assign) to see who is busy when.'
    notes.push({
      code: 'unassigned',
      text: nobodys === shown ? `None of these ${plural(shown, 'deadline')} is assigned to anyone yet. ${assign}` : `${plural(nobodys, 'deadline')} of these ${shown.toLocaleString('en-GB')} ${nobodys === 1 ? 'is' : 'are'} nobody’s yet. ${assign}`
    })
  }
  if (fees.clientsWithFees === 0) {
    notes.push({ code: 'no_fees', text: 'No fees are recorded yet. Add each service’s fee and how often it is billed (open a client, then its services), or the client’s own fee, and billing is forecast here.' })
  }
  if (fees.unscheduled > 0) {
    notes.push({ code: 'unscheduled_fees', text: `${plural(fees.unscheduled, 'one-off fee')} ${fees.unscheduled === 1 ? 'has' : 'have'} no date, so ${fees.unscheduled === 1 ? 'it is' : 'they are'} left out of the billing forecast.` })
  }
  if (cash.invoices === 0) notes.push({ code: 'no_invoices', text: 'No invoices yet. The cash view fills in as invoices and money received are recorded in Billing.' })

  return {
    today,
    scope: staff ? 'own' : 'practice',
    whose: q.whose,
    months,
    workload: { overdue, oldestOverdueDays: oldest, byMonth, byKind, byPerson, busiest, tasks, wip },
    fees,
    cash,
    people,
    notes
  }
}

/** How many clients have unbilled work by the chosen people (the "everyone" figure comes from unbilledWip). */
function wipClientCount(db: Db, actor: Actor, whose: ForecastWhose): number {
  const scope = clientScopeSql(actor, 'c')
  const who = whose === 'unassigned' ? 'w.person_id IS NULL' : 'w.person_id = ?'
  const params = whose === 'unassigned' ? [] : [whose === 'mine' ? actor.id : Number(whose.slice('person:'.length))]
  return (
    db.prepare(`SELECT count(DISTINCT w.client_id) AS n FROM wip_entries w JOIN clients c ON c.id = w.client_id WHERE w.invoice_id IS NULL AND w.billable = 1 AND ${who} AND ${scope.sql}`).get(...params, ...scope.params) as { n: number }
  ).n
}
