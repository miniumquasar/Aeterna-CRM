/**
 * What the assistant on this computer is given to summarise: the practice's
 * months ahead, or one client's file, as plain text — built from the same
 * lists every screen uses (the open-deadline list, open tasks, the
 * receivables rule, AML standing), never re-derived. Only what a briefing
 * needs: never a password, a tax reference, an NI number or an
 * authentication code — the client's own references, and anything shaped
 * like one, are withheld even when an issue or a note quotes them. The
 * person sees exactly this text beside the summary, to check it against.
 */
import type { ServiceFrequency } from '@shared/contracts/clients'
import { annualPence, serviceLabel } from '@shared/domain/clients'
import { companyStatusLabel, CLIENT_STATUS_LABELS, type ClientStatus } from '@shared/domain/client-status'
import { addDays, formatCivilDate, todayInLondon } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import { notFound } from '../../ipc/errors'
import { clientAml, amlSummary } from '../../records/aml/checks'
import { liveClientsSql } from '../../records/clients'
import { openDeadlines } from '../../records/compliance'
import { clientReceivables, openTasks, receivablesSummary, taskSummary, unbilledWip } from '../../records/work'
import { listChanges } from '../companies-house/watch'
import { referencesOf, withholdIdentifiers } from './redact'

export const FORECAST_INSTRUCTION =
  'You are helping a UK accountancy practice plan its months ahead. From the figures below, write a short briefing for the partner: ' +
  'where the pressure falls (which months, which people, what kind of work), what is overdue now, and the money owed and expected. ' +
  'Then give two or three practical suggestions. Use only the figures given; never invent figures or dates; if something is not recorded, say so. ' +
  'Plain British English, no more than 180 words.'

export const CLIENT_INSTRUCTION =
  'You are helping a UK accountancy practice. From the client record below, write a short briefing for the partner: what needs doing, ' +
  'most urgent first, with dates; anything at risk; and the next step. Use only the facts given; never invent figures or dates; ' +
  'if something is not recorded, say so. Plain British English, no more than 150 words.'

const pence = (n: number): string => formatPence(n)
const day = (d: string | null): string => formatCivilDate(d, 'short', 'no date')
const when = (daysLeft: number): string => (daysLeft < 0 ? `overdue by ${-daysLeft} day${daysLeft === -1 ? '' : 's'}` : daysLeft === 0 ? 'due today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`)
const monthLabel = (d: string): string => new Date(`${d.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const count = (map: Map<string, number>, key: string): void => void map.set(key, (map.get(key) ?? 0) + 1)
const top = (map: Map<string, number>, n: number): string => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k, v]) => `${k} ${v}`).join('; ')

/** The months ahead as the assistant reads them: the open deadlines and tasks by month, kind and person, fees expected, and the money. */
export function forecastContext(db: Db, actor: Actor, now: Date): string {
  const today = todayInLondon(now)
  const horizon = addDays(today, 365)
  const scope = actor.role === 'staff' ? 'my clients' : 'the whole practice'
  const lines: string[] = [`Forecast for ${scope}, made on ${day(today)}, for the next twelve months.`]

  const deadlines = openDeadlines(db, actor, { includeOverdue: true, withinDays: 365, now })
  const overdue = deadlines.filter((d) => d.daysLeft < 0)
  const byMonth = new Map<string, number>()
  const byKind = new Map<string, number>()
  const byPerson = new Map<string, number>()
  const overdueByPerson = new Map<string, number>()
  for (const d of deadlines) {
    if (d.daysLeft >= 0) count(byMonth, monthLabel(d.dueDate))
    count(byKind, d.kindLabel)
    count(byPerson, d.assignee?.name ?? 'nobody yet')
    if (d.daysLeft < 0) count(overdueByPerson, d.assignee?.name ?? 'nobody yet')
  }
  lines.push('', 'DEADLINES')
  lines.push(`Overdue now: ${overdue.length}${overdue.length ? `, the oldest ${-overdue[0].daysLeft} days late (${overdue[0].client.name}, ${overdue[0].kindLabel})` : ''}.`)
  lines.push(byMonth.size ? `Due by month: ${[...byMonth.entries()].map(([m, n]) => `${m} ${n}`).join('; ')}.` : 'Nothing due in the next twelve months.')
  if (byKind.size) lines.push(`By kind of work (overdue and ahead): ${top(byKind, 8)}.`)
  if (byPerson.size) lines.push(`By person: ${[...byPerson.entries()].map(([p, n]) => `${p} ${n} (${overdueByPerson.get(p) ?? 0} overdue)`).join('; ')}.`)

  const tasks = taskSummary(db, actor, now)
  const open = openTasks(db, actor, { now })
  const tasksByMonth = new Map<string, number>()
  let undated = 0
  for (const t of open) {
    if (!t.dueDate) undated += 1
    else if ((t.daysLeft ?? 0) >= 0 && t.dueDate <= horizon) count(tasksByMonth, monthLabel(t.dueDate))
  }
  lines.push(tasks.open ? `Tasks: ${tasks.open} open, ${tasks.overdue} overdue, ${tasks.dueThisWeek} due this week${tasksByMonth.size ? `; by month: ${[...tasksByMonth.entries()].map(([m, n]) => `${m} ${n}`).join('; ')}` : ''}; ${undated} with no date.` : 'Tasks: none open.')
  const wip = unbilledWip(db, actor)
  if (wip.unbilledPence) lines.push(`Work in progress not yet billed: ${pence(wip.unbilledPence)} across ${wip.clients} client${wip.clients === 1 ? '' : 's'}.`)

  lines.push('', 'FEES')
  const fees = db
    .prepare(`SELECT s.service, s.frequency, s.fee_pence FROM client_services s JOIN clients c ON c.id = s.client_id WHERE s.active = 1 AND ${liveClientsSql('c')} AND ${clientScopeSql(actor, 'c').sql}`)
    .all(...clientScopeSql(actor, 'c').params) as Array<{ service: string; frequency: string; fee_pence: number | null }>
  const yearly = fees.reduce((sum, s) => sum + (annualPence(s.fee_pence, s.frequency as ServiceFrequency) ?? 0), 0)
  const priced = fees.filter((s) => s.fee_pence !== null).length
  if (!fees.length) lines.push('No services with fees are recorded.')
  else {
    const byService = new Map<string, number>()
    for (const s of fees) byService.set(serviceLabel(s.service), (byService.get(serviceLabel(s.service)) ?? 0) + (annualPence(s.fee_pence, s.frequency as ServiceFrequency) ?? 0))
    lines.push(`Recurring fees a year from ${priced} priced service${priced === 1 ? '' : 's'} (${fees.length - priced} without a fee): ${pence(yearly)}.`)
    lines.push(`By service: ${[...byService.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${pence(v)}`).join('; ')}.`)
  }

  lines.push('', 'MONEY')
  const money = receivablesSummary(db, actor, now)
  if (!money.openInvoices && !money.owedPence && !money.receivedPence) lines.push('No invoices are recorded.')
  else {
    lines.push(`Owed to the practice now: ${pence(money.owedPence)} across ${money.openInvoices} open invoice${money.openInvoices === 1 ? '' : 's'}, of which ${pence(money.overduePence)} is overdue (${money.overdueInvoices} invoice${money.overdueInvoices === 1 ? '' : 's'}); ${pence(money.creditPence)} held as credit; ${money.draftInvoices} draft${money.draftInvoices === 1 ? '' : 's'} not yet issued.`)
    lines.push(`Aged: ${Object.entries(money.aged).map(([k, v]) => `${k.replace(/_/g, ' ')} ${pence(v as number)}`).join('; ')}.`)
  }

  const aml = amlSummary(db, actor, now)
  lines.push('', 'AML')
  lines.push(`${aml.clients} current client${aml.clients === 1 ? '' : 's'}: ${aml.overdue} review${aml.overdue === 1 ? '' : 's'} overdue, ${aml.dueSoon} due soon, ${aml.noCheck} with no check, ${aml.highRisk} high risk, ${aml.notVerified} not yet verified.`)
  // The only free text here is an 'other' deadline's own title: withhold its client's references, and anything shaped like one.
  const typed = new Set(deadlines.filter((d) => d.kind === 'other').map((d) => d.client.id))
  return withholdIdentifiers(lines.join('\n'), [...typed].flatMap((id) => referencesOf(db, id)))
}

interface ClientFacts {
  id: number
  name: string
  code: string
  type: string
  status: ClientStatus
  company_number: string | null
  company_status: string | null
  year_end_month: number | null
  year_end_day: number | null
  assignee: string | null
  partner: string | null
  engagement_letter_on: string | null
  relationship_ended_on: string | null
  notes: string | null
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** One client's file as the assistant reads it. Staff: their own clients only. */
export function clientContext(db: Db, actor: Actor, clientId: number, now: Date): string {
  assertClientAccess(db, actor, clientId)
  const c = db
    .prepare(
      `SELECT c.id, c.name, c.code, c.type, c.status, c.company_number, c.company_status, c.year_end_month, c.year_end_day, a.name AS assignee, p.name AS partner,
              c.engagement_letter_on, c.relationship_ended_on, c.notes
         FROM clients c LEFT JOIN users a ON a.id = c.assigned_to LEFT JOIN users p ON p.id = c.partner_id WHERE c.id = ?`
    )
    .get(clientId) as ClientFacts | undefined
  if (!c) throw notFound('That client no longer exists.')
  const today = todayInLondon(now)
  const lines: string[] = []
  lines.push(`Client: ${c.name} (${c.code}), ${c.type.replace(/_/g, ' ')}, status ${CLIENT_STATUS_LABELS[c.status] ?? c.status}, looked after by ${c.assignee ?? 'nobody yet'}${c.partner ? `, partner ${c.partner}` : ''}.`)
  if (c.company_number) lines.push(`Company ${c.company_number}${c.company_status ? `, ${companyStatusLabel(c.company_status)}` : ''}${c.year_end_month && c.year_end_day ? `, year end ${c.year_end_day} ${MONTHS[c.year_end_month - 1]}` : ''}.`)
  else if (c.year_end_month && c.year_end_day) lines.push(`Year end ${c.year_end_day} ${MONTHS[c.year_end_month - 1]}.`)
  lines.push(`Engagement letter: ${c.engagement_letter_on ? `signed ${day(c.engagement_letter_on)}` : 'not recorded'}.${c.relationship_ended_on ? ` The relationship ended ${day(c.relationship_ended_on)}.` : ''}`)

  const services = db.prepare('SELECT service, frequency, fee_pence FROM client_services WHERE client_id = ? AND active = 1 ORDER BY service').all(clientId) as Array<{ service: string; frequency: string; fee_pence: number | null }>
  if (services.length) lines.push(`Services: ${services.map((s) => `${serviceLabel(s.service)}${s.fee_pence !== null ? ` (${pence(s.fee_pence)} ${s.frequency.replace(/_/g, ' ')})` : ''}`).join(', ')}.`)

  const deadlines = openDeadlines(db, actor, { includeOverdue: true, withinDays: 365, clientId, now })
  lines.push('', 'DEADLINES')
  if (!deadlines.length) lines.push('No open deadlines in the next year.')
  for (const d of deadlines.slice(0, 15)) lines.push(`${d.kindLabel}, ${d.period}: due ${day(d.dueDate)}, ${when(d.daysLeft)}${d.assignee ? `, with ${d.assignee.name}` : ''}.`)

  const tasks = openTasks(db, actor, { clientId, now })
  if (tasks.length) {
    lines.push('', 'OPEN TASKS')
    for (const t of tasks.slice(0, 10)) lines.push(`${t.title}${t.dueDate ? ` (due ${day(t.dueDate)}, ${when(t.daysLeft ?? 0)})` : ' (no date)'}${t.assignee ? `, with ${t.assignee.name}` : ''}.`)
  }

  const money = clientReceivables(db, actor, clientId, now)
  lines.push('', 'MONEY')
  lines.push(money.invoicedPence || money.receivedPence ? `Invoiced ${pence(money.invoicedPence)}; received ${pence(money.receivedPence)}; owed ${pence(money.owedPence)}, of which ${pence(money.overduePence)} overdue (${money.overdueInvoices} invoice${money.overdueInvoices === 1 ? '' : 's'}); credit ${pence(money.creditPence)}.` : 'No invoices recorded.')

  const aml = clientAml(db, actor, clientId, now)
  lines.push('', 'AML')
  lines.push(
    aml.standing.checks
      ? `${aml.standing.label}; risk ${aml.standing.riskLevel ?? 'not set'}; due diligence ${aml.standing.cddDone ? 'satisfied' : 'not satisfied'}${aml.standing.reviewDueOn ? `; review due ${day(aml.standing.reviewDueOn)}` : ''}.`
      : 'No AML check recorded.'
  )

  const issues = db
    .prepare("SELECT severity, title FROM data_issues WHERE client_id = ? AND status IN ('open', 'in_progress') ORDER BY CASE severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id LIMIT 8")
    .all(clientId) as Array<{ severity: string; title: string }>
  if (issues.length) {
    lines.push('', 'OPEN ISSUES IN THE RECORDS')
    for (const i of issues) lines.push(`${i.severity}: ${i.title.slice(0, 160)}`)
  }

  const changes = listChanges(db, actor, { days: 90, clientId, limit: 10 }, now)
  if (changes.length) {
    lines.push('', 'COMPANIES HOUSE (LAST 90 DAYS)')
    for (const ch of changes) lines.push(`${day(ch.foundAt.slice(0, 10))}${ch.redFlag ? ' RED FLAG' : ''}: ${ch.summary}`)
  }
  if (c.notes) lines.push('', 'NOTES', c.notes.slice(0, 600))
  lines.push('', `Today is ${day(today)}.`)
  // Issues an import found, and notes, can quote a reference: none reaches the assistant.
  return withholdIdentifiers(lines.join('\n'), referencesOf(db, clientId))
}
