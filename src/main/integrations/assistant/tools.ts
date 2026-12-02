/**
 * The assistant's look-ups. Each runs for the signed-in person with exactly
 * their access: staff reach only their own clients, references come back
 * withheld, and the one change (adding a task) goes through the same rules
 * and audit trail as the screens — refused while the app is read-only.
 * Every list is the same list the screens show (open deadlines, open tasks,
 * the receivables rule, AML standing), never re-derived.
 */
import type { ClientType } from '@shared/contracts/clients'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { companyStatusLabel, CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import { todayInLondon, formatCivilDate, isCivilDate } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { firmName } from '../../auth'
import { clientAml } from '../../records/aml/checks'
import { liveClientsSql } from '../../records/clients'
import { searchClients } from '../../records/clients/list'
import { listServices } from '../../records/clients/services'
import { openDeadlines } from '../../records/compliance'
import { allClientReceivables, clientReceivables, openTasks, receivablesSummary } from '../../records/work'
import { saveTask } from '../../records/work/tasks'
import { listChanges } from '../companies-house/watch'
import { referencesOf, withholdIdentifiers } from './redact'

export const TOOL_NAMES = ['search_clients', 'get_client', 'get_deadlines', 'get_overdue_clients', 'get_tasks', 'create_task', 'get_money', 'get_aml', 'count_clients_by_type', 'get_companies_house_changes', 'get_firm'] as const
export type ToolName = (typeof TOOL_NAMES)[number]

/** What the model is told it can do. */
export const TOOLS_TEXT = `To look something up or add a task, reply with exactly one JSON object and nothing else:
{"tool": "<name>", "args": {<arguments>}}
You will then see the tool's result, and carry on with your answer. Never make up a tool result.

Tools:
- search_clients(query) — find clients by name or code
- get_client(client) — one client's details, services and company status (client: an id, a code such as CL0042, or a name)
- get_deadlines(days?, client?) — open deadlines: the overdue ones, then those due within this many days (default 30)
- get_overdue_clients() — clients with overdue deadlines, most overdue first
- get_tasks(client?) — open tasks, for one client or all
- create_task(title, client?, due_date?, priority?) — add a task (date YYYY-MM-DD; priority low, normal, high or urgent)
- get_money(client?) — what is owed and overdue, for one client or the whole practice
- get_aml(client) — a client's AML standing
- count_clients_by_type() — how many current clients of each type
- get_companies_house_changes(client?, days?) — what Companies House has noticed about client companies (default 30 days)
- get_firm() — the practice's name`

/** What the assistant did, in words, for the conversation. */
export function toolSummary(tool: string, args: Record<string, unknown>): string {
  const client = args.client !== undefined && args.client !== null && args.client !== '' ? ` for ${String(args.client)}` : ''
  switch (tool as ToolName) {
    case 'search_clients':
      return `Searched for clients matching “${String(args.query ?? '').slice(0, 60)}”`
    case 'get_client':
      return `Read the client record${client}`
    case 'get_deadlines':
      return `Looked up open deadlines${client}`
    case 'get_overdue_clients':
      return 'Looked up clients with overdue deadlines'
    case 'get_tasks':
      return `Looked up open tasks${client}`
    case 'create_task':
      return `Added the task “${String(args.title ?? '').slice(0, 60)}”${client}`
    case 'get_money':
      return `Looked up what is owed${client}`
    case 'get_aml':
      return `Read the AML standing${client}`
    case 'count_clients_by_type':
      return 'Counted clients by type'
    case 'get_companies_house_changes':
      return `Read the Companies House changes${client}`
    case 'get_firm':
      return 'Read the practice’s details'
    default:
      return `Tried a tool called “${tool.slice(0, 40)}”`
  }
}

/** Reads a short string argument from the model's tool call. */
const arg = (args: Record<string, unknown>, key: string, max = 200): string | null => {
  const v = args[key]
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = String(v).trim()
  return t ? t.slice(0, max) : null
}

/** The client the model means: an id, a code, or a name (the best match). Throws a plain sentence when none fits. */
export function resolveClient(db: Db, actor: Actor, value: unknown): { id: number; name: string; code: string } {
  const raw = value === undefined || value === null ? '' : String(value).trim()
  if (!raw) throw new UserFacingError('invalid', 'Say which client: a code such as CL0042, or the name.')
  const found = (id: number): { id: number; name: string; code: string } | null => {
    const row = db.prepare('SELECT id, name, code FROM clients WHERE id = ?').get(id) as { id: number; name: string; code: string } | undefined
    if (!row) return null
    assertClientAccess(db, actor, row.id)
    return row
  }
  if (/^\d+$/.test(raw)) {
    const byId = found(Number(raw))
    if (byId) return byId
  }
  const byCode = db.prepare('SELECT id FROM clients WHERE code = ? COLLATE NOCASE').get(raw) as { id: number } | undefined
  if (byCode) return found(byCode.id)!
  const matches = searchClients(db, actor, { query: raw, limit: 5 })
  if (!matches.length) throw new UserFacingError('not_found', `No client matches “${raw.slice(0, 60)}”.`)
  const exact = matches.find((m) => m.sameName) ?? (matches.length === 1 ? matches[0] : null)
  if (!exact) throw new UserFacingError('invalid', `Several clients match “${raw.slice(0, 60)}”: ${matches.map((m) => `${m.name} (${m.code})`).join(', ')}. Say which.`)
  return { id: exact.id, name: exact.name, code: exact.code }
}

const clientArgOf = (db: Db, actor: Actor, args: Record<string, unknown>): { id: number; name: string; code: string } | null => {
  const v = args.client ?? args.client_id ?? args.client_code ?? args.client_ref ?? args.ref
  return v === undefined || v === null || v === '' ? null : resolveClient(db, actor, v)
}

const dayWords = (daysLeft: number | null): string => (daysLeft === null ? 'no date' : daysLeft < 0 ? `${-daysLeft} days overdue` : daysLeft === 0 ? 'due today' : `due in ${daysLeft} days`)

/**
 * Every string in a look-up's result with references withheld: the given
 * clients' own, as recorded, and anything shaped like one.
 */
function withheld(value: unknown, references: readonly string[]): unknown {
  if (typeof value === 'string') return withholdIdentifiers(value, references)
  if (Array.isArray(value)) return value.map((v) => withheld(v, references))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withheld(v, references)]))
  return value
}

/**
 * Runs one tool for the signed-in person. `refusal` says why nothing can be
 * written just now (read-only), or null. The result is what the model reads:
 * every free-text field (task and deadline titles, notes, Companies House
 * summaries) comes back with references withheld, in this one place.
 */
export function executeTool(db: Db, actor: Actor, tool: string, args: Record<string, unknown>, now: Date, refusal: () => string | null): unknown {
  // The clients the result is about, whose own references are taken out wherever they appear.
  const about = new Set<number>()
  const result = lookUp(db, actor, tool, args, now, refusal, about)
  return withheld(result, [...about].flatMap((id) => referencesOf(db, id)))
}

function lookUp(db: Db, actor: Actor, tool: string, args: Record<string, unknown>, now: Date, refusal: () => string | null, about: Set<number>): unknown {
  const today = todayInLondon(now)
  const clientArg = (a: Record<string, unknown>): { id: number; name: string; code: string } | null => {
    const c = clientArgOf(db, actor, a)
    if (c) about.add(c.id)
    return c
  }
  /** Notes a listed row's client, so their own references are withheld from it. */
  const aboutClient = <T>(row: T, client: { id: number } | null | undefined): T => {
    if (client) about.add(client.id)
    return row
  }
  switch (tool as ToolName) {
    case 'search_clients': {
      const query = arg(args, 'query', 100) ?? arg(args, 'name', 100) ?? ''
      if (!query) return { error: 'Give a name or code to search for.' }
      return searchClients(db, actor, { query, limit: 10 }).map((r) => ({ id: r.id, code: r.code, name: r.name, type: CLIENT_TYPE_LABELS[r.type], status: CLIENT_STATUS_LABELS[r.status], no_longer_a_client: r.noLonger }))
    }
    case 'get_client': {
      const c = clientArg(args)
      if (!c) return { error: 'Say which client.' }
      const row = db
        .prepare(
          `SELECT c.id, c.code, c.name, c.trading_name, c.type, c.status, c.company_number, c.company_status, c.incorporation_date, c.year_end_month, c.year_end_day, c.email, c.phone,
                  c.town, c.postcode, c.engagement_letter_on, c.notes, a.name AS assignee, p.name AS partner
             FROM clients c LEFT JOIN users a ON a.id = c.assigned_to LEFT JOIN users p ON p.id = c.partner_id WHERE c.id = ?`
        )
        .get(c.id) as Record<string, unknown>
      const services = listServices(db, actor, c.id)
        .filter((s) => s.active)
        .map((s) => ({ service: s.label, fee: s.feePence === null ? 'no fee recorded' : `${formatPence(s.feePence)} ${s.frequency.replace(/_/g, ' ')}` }))
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        trading_name: row.trading_name,
        type: CLIENT_TYPE_LABELS[row.type as ClientType] ?? row.type,
        status: CLIENT_STATUS_LABELS[row.status as keyof typeof CLIENT_STATUS_LABELS] ?? row.status,
        company_number: row.company_number,
        company_status: companyStatusLabel(row.company_status as string | null),
        incorporated: row.incorporation_date,
        year_end: row.year_end_month ? `${row.year_end_day}/${row.year_end_month}` : null,
        looked_after_by: row.assignee ?? 'nobody yet',
        partner: row.partner,
        email: row.email,
        phone: row.phone,
        town: row.town,
        postcode: row.postcode,
        engagement_letter_signed: row.engagement_letter_on,
        services,
        notes: typeof row.notes === 'string' ? row.notes.slice(0, 600) : null,
        note: 'Tax references, NI numbers and authentication codes are never given to the assistant.'
      }
    }
    case 'get_deadlines': {
      const days = Math.max(1, Math.min(365, Math.trunc(Number(args.days) || 30)))
      const c = clientArg(args)
      return openDeadlines(db, actor, { includeOverdue: true, withinDays: days, clientId: c?.id ?? null, now })
        .slice(0, 25)
        .map((d) => aboutClient({ client: `${d.client.name} (${d.client.code})`, deadline: d.kindLabel, period: d.period, due: d.dueDate, when: dayWords(d.daysLeft), with: d.assignee?.name ?? 'nobody yet' }, d.client))
    }
    case 'get_overdue_clients': {
      type Late = { client: string; overdue: number; oldest_days_late: number; deadlines: string[] }
      const byClient = new Map<number, Late>()
      for (const d of openDeadlines(db, actor, { includeOverdue: true, withinDays: -1, now })) {
        if (d.daysLeft >= 0) continue
        const c: Late = byClient.get(d.client.id) ?? { client: `${d.client.name} (${d.client.code})`, overdue: 0, oldest_days_late: 0, deadlines: [] }
        c.overdue += 1
        c.oldest_days_late = Math.max(c.oldest_days_late, -d.daysLeft)
        c.deadlines.push(`${d.kindLabel} due ${d.dueDate}`)
        byClient.set(d.client.id, c)
      }
      return [...byClient.entries()]
        .sort((a, b) => b[1].oldest_days_late - a[1].oldest_days_late)
        .slice(0, 15)
        .map(([id, late]) => aboutClient(late, { id }))
    }
    case 'get_tasks': {
      const c = clientArg(args)
      return openTasks(db, actor, { clientId: c?.id ?? null, now })
        .slice(0, 20)
        .map((t) => aboutClient({ id: t.id, title: t.title, client: t.client ? `${t.client.name} (${t.client.code})` : 'the practice', due: t.dueDate, when: dayWords(t.daysLeft), priority: t.priority, with: t.assignee?.name ?? 'nobody yet' }, t.client))
    }
    case 'create_task': {
      const why = refusal()
      if (why) return { error: why }
      const title = arg(args, 'title', 200) ?? arg(args, 'description', 200)
      if (!title) return { error: 'Give the task a title.' }
      const c = clientArg(args)
      const due = arg(args, 'due_date', 10) ?? arg(args, 'due', 10)
      if (due && !isCivilDate(due)) return { error: 'The due date must be YYYY-MM-DD.' }
      const given = String(args.priority ?? '').toLowerCase()
      const priority = given === 'medium' ? 'normal' : ['low', 'normal', 'high', 'urgent'].includes(given) ? (given as 'low' | 'normal' | 'high' | 'urgent') : undefined
      const task = saveTask(db, actor, { values: { title, clientId: c?.id ?? null, dueDate: due ?? null, priority, notes: 'Added by the assistant.' } }, now)
      return { created: true, id: task.id, title: task.title, due: task.dueDate, client: c ? `${c.name} (${c.code})` : null }
    }
    case 'get_money': {
      const c = clientArg(args)
      if (c) {
        const m = clientReceivables(db, actor, c.id, now)
        return { client: `${c.name} (${c.code})`, invoiced: formatPence(m.invoicedPence), received: formatPence(m.receivedPence), owed: formatPence(m.owedPence), overdue: formatPence(m.overduePence), overdue_invoices: m.overdueInvoices, credit_held: formatPence(m.creditPence) }
      }
      const s = receivablesSummary(db, actor, now)
      const owing = allClientReceivables(db, actor, now)
        .filter((b) => b.owedPence > 0)
        .slice(0, 10)
        .map((b) => ({ client: `${b.client.name} (${b.client.code})`, owed: formatPence(b.owedPence), overdue: formatPence(b.overduePence) }))
      return { owed: formatPence(s.owedPence), overdue: formatPence(s.overduePence), open_invoices: s.openInvoices, overdue_invoices: s.overdueInvoices, clients_owing: s.clientsOwing, unbilled_work: formatPence(s.unbilledWipPence), most_owed: owing }
    }
    case 'get_aml': {
      const c = clientArg(args)
      if (!c) return { error: 'Say which client.' }
      const a = clientAml(db, actor, c.id, now)
      return { client: `${c.name} (${c.code})`, standing: a.standing.label, risk: a.standing.riskLevel ?? 'not set', due_diligence_satisfied: a.standing.cddDone, review_due: a.standing.reviewDueOn, checks_on_file: a.standing.checks }
    }
    case 'count_clients_by_type': {
      const scope = clientScopeSql(actor, 'c')
      const rows = db.prepare(`SELECT c.type, count(*) AS n FROM clients c WHERE ${liveClientsSql('c')} AND ${scope.sql} GROUP BY c.type ORDER BY n DESC`).all(...scope.params) as Array<{ type: ClientType; n: number }>
      return rows.map((r) => ({ type: CLIENT_TYPE_LABELS[r.type] ?? r.type, clients: r.n }))
    }
    case 'get_companies_house_changes': {
      const c = clientArg(args)
      const days = Math.max(1, Math.min(400, Math.trunc(Number(args.days) || 30)))
      return listChanges(db, actor, { days, clientId: c?.id ?? null, limit: 25 }, now).map((ch) =>
        aboutClient({ client: ch.client ? `${ch.client.name} (${ch.client.code})` : ch.companyNumber, found: formatCivilDate(ch.foundAt.slice(0, 10)), red_flag: ch.redFlag, change: ch.summary }, ch.client)
      )
    }
    case 'get_firm':
      return { firm: firmName(db) ?? 'the practice', today }
    default:
      return { error: `There is no tool called “${tool.slice(0, 60)}”. Use one from the list.` }
  }
}
