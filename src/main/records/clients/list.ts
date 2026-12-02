/**
 * The client list, "tick every match", the list's filter choices and the
 * search behind Go to… and the client pickers.
 *
 * Staff see only the clients assigned to them; managers and partners see
 * everyone. The filters that SQL answers well (type, status, who looks after
 * the client, a running service) run in SQL; the search, the view (current,
 * no longer, everyone), the sort and the page run here, so the counts for
 * each view, the matches among no-longer clients and the order on screen
 * all come from the same rows. A practice of tens of thousands of clients
 * is still answered in a few milliseconds.
 */
import {
  CLIENT_SORT_KEYS,
  DEFAULT_PAGE_SIZE,
  MAX_BULK,
  MAX_PAGE_SIZE,
  type AssigneeFilter,
  type ClientFilterOptions,
  type ClientIds,
  type ClientIdsQuery,
  type ClientListItem,
  type ClientListPage,
  type ClientListQuery,
  type ClientSearchQuery,
  type ClientSearchResult,
  type ClientSort,
  type ClientSortKey,
  type ClientType,
  type ContactRole,
  type MemberKind,
  type OtherNameKind
} from '@shared/contracts/clients'
import {
  CLIENT_TYPE_LABELS,
  isClientType,
  serviceLabel,
  CONTACT_ROLE_LABELS,
  MEMBER_KIND_LABELS,
  OTHER_NAME_KIND_LABELS
} from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_VIEWS, isClientStatus, isNoLongerClient, noLongerLabel, type ClientStatus, type ClientView } from '@shared/domain/client-status'
import { formatUtr, formatVatNumber } from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid } from '../../ipc/errors'
import { optionalInteger, optionalText } from '../../ipc/input'
import { person, yearEndOf } from './rows'
import { matchClient, nameKey, type SearchableClient } from './search'

interface ListRow {
  id: number
  code: string
  name: string
  trading_name: string | null
  type: ClientType
  status: ClientStatus
  company_status: string | null
  company_number: string | null
  assigned_to: number | null
  assignee_name: string | null
  partner_id: number | null
  partner_name: string | null
  year_end_month: number | null
  year_end_day: number | null
  email: string | null
  phone: string | null
  updated_at: string
  utr: string | null
  ct_utr: string | null
  vat_number: string | null
  paye_ref: string | null
  accounts_office_ref: string | null
  charity_number: string | null
}

interface Filters {
  type: ClientType | null
  status: ClientStatus | null
  assignee: AssigneeFilter | null
  service: string | null
}

// ── Reading what the screen sent ────────────────────────────────────────────

function readFilters(q: Record<string, unknown>): Filters {
  const type = q.type === null || q.type === undefined || q.type === '' ? null : q.type
  if (type !== null && !isClientType(type)) throw invalid('That type of client isn’t one of the choices.', 'type')
  const status = q.status === null || q.status === undefined || q.status === '' ? null : q.status
  if (status !== null && !isClientStatus(status)) throw invalid('That status isn’t one of the choices.', 'status')
  let assignee: AssigneeFilter | null = null
  if (q.assignee === 'me' || q.assignee === 'unassigned') assignee = q.assignee
  else if (q.assignee !== null && q.assignee !== undefined && q.assignee !== '') {
    const id = optionalInteger(q.assignee, 'assignee', 'The person', { min: 1 })
    if (id === null) throw invalid('Choose who looks after the clients from the list.', 'assignee')
    assignee = id
  }
  const service = optionalText(q.service, 'service', 'The service', { max: 60 })
  return { type: type as ClientType | null, status: status as ClientStatus | null, assignee, service }
}

function readView(value: unknown): ClientView {
  if (value === null || value === undefined || value === '') return 'current'
  if (typeof value === 'string' && (CLIENT_VIEWS as readonly string[]).includes(value)) return value as ClientView
  throw invalid('That view isn’t one of the choices.', 'view')
}

function readSort(value: unknown, searching: boolean): ClientSort {
  const fallback: ClientSort = searching ? { by: 'relevance', direction: 'desc' } : { by: 'name', direction: 'asc' }
  if (value === null || value === undefined) return fallback
  if (typeof value !== 'object') throw invalid('That sort isn’t one of the choices.', 'sort')
  const { by, direction } = value as { by?: unknown; direction?: unknown }
  if (typeof by !== 'string' || !(CLIENT_SORT_KEYS as readonly string[]).includes(by)) throw invalid('That sort isn’t one of the choices.', 'sort')
  if (direction !== 'asc' && direction !== 'desc') throw invalid('That sort isn’t one of the choices.', 'sort')
  // Relevance only means something while searching.
  if (by === 'relevance' && !searching) return fallback
  return { by: by as ClientSortKey, direction }
}

const queryText = (value: unknown): string => {
  const text = optionalText(value, 'search', 'The search', { max: 200 })
  return text ?? ''
}

// ── The rows ────────────────────────────────────────────────────────────────

const SELECT_LIST = `
  SELECT c.id, c.code, c.name, c.trading_name, c.type, c.status, c.company_status, c.company_number,
    c.assigned_to, a.name AS assignee_name, c.partner_id, p.name AS partner_name,
    c.year_end_month, c.year_end_day, c.email, c.phone, c.updated_at,
    c.utr, c.ct_utr, c.vat_number, c.paye_ref, c.accounts_office_ref, c.charity_number
  FROM clients c
  LEFT JOIN users a ON a.id = c.assigned_to
  LEFT JOIN users p ON p.id = c.partner_id`

function filteredRows(db: Db, actor: Actor, filters: Filters): ListRow[] {
  const scope = clientScopeSql(actor, 'c')
  const where: string[] = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (filters.type) {
    where.push('c.type = ?')
    params.push(filters.type)
  }
  if (filters.status) {
    where.push('c.status = ?')
    params.push(filters.status)
  }
  if (filters.assignee === 'me') {
    where.push('c.assigned_to = ?')
    params.push(actor.id)
  } else if (filters.assignee === 'unassigned') {
    where.push('c.assigned_to IS NULL')
  } else if (typeof filters.assignee === 'number') {
    where.push('c.assigned_to = ?')
    params.push(filters.assignee)
  }
  if (filters.service) {
    where.push('EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = ? AND s.active = 1)')
    params.push(filters.service)
  }
  return db.prepare(`${SELECT_LIST} WHERE ${where.join(' AND ')}`).all(...params) as ListRow[]
}

interface Extras {
  otherNames: Map<number, Array<{ name: string; kind: OtherNameKind }>>
  people: Map<number, Array<{ name: string; role: string }>>
  references: Map<number, Array<{ label: string; value: string; display?: string }>>
}

const push = <T>(map: Map<number, T[]>, id: number, value: T): void => {
  const list = map.get(id)
  if (list) list.push(value)
  else map.set(id, [value])
}

/** What else a search looks at: other names, the people at each client and the references in its registers. */
function searchExtras(db: Db): Extras {
  const otherNames = new Map<number, Array<{ name: string; kind: OtherNameKind }>>()
  for (const r of db.prepare('SELECT client_id, name, kind FROM client_other_names').iterate() as IterableIterator<{ client_id: number; name: string; kind: OtherNameKind }>) {
    push(otherNames, r.client_id, { name: r.name, kind: r.kind })
  }
  const people = new Map<number, Array<{ name: string; role: string }>>()
  for (const r of db.prepare('SELECT client_id, name, role FROM client_contacts').iterate() as IterableIterator<{ client_id: number; name: string; role: ContactRole }>) {
    push(people, r.client_id, { name: r.name, role: CONTACT_ROLE_LABELS[r.role] ?? 'Contact' })
  }
  for (const r of db.prepare('SELECT client_id, name, kind FROM client_members WHERE resigned_on IS NULL').iterate() as IterableIterator<{ client_id: number; name: string; kind: MemberKind }>) {
    push(people, r.client_id, { name: r.name, role: MEMBER_KIND_LABELS[r.kind] ?? 'Member' })
  }
  const references = new Map<number, Array<{ label: string; value: string; display?: string }>>()
  for (const r of db.prepare('SELECT client_id, paye_reference, accounts_office_ref FROM payroll_schemes').iterate() as IterableIterator<{
    client_id: number
    paye_reference: string
    accounts_office_ref: string | null
  }>) {
    push(references, r.client_id, { label: 'PAYE reference', value: r.paye_reference })
    if (r.accounts_office_ref) push(references, r.client_id, { label: 'Accounts Office reference', value: r.accounts_office_ref })
  }
  for (const r of db.prepare('SELECT client_id, utr FROM sa_registrations WHERE utr IS NOT NULL').iterate() as IterableIterator<{ client_id: number; utr: string }>) {
    push(references, r.client_id, { label: 'Self Assessment UTR', value: r.utr, display: formatUtr(r.utr) })
  }
  for (const r of db.prepare('SELECT client_id, letter_code FROM pension_schemes WHERE letter_code IS NOT NULL').iterate() as IterableIterator<{ client_id: number; letter_code: string }>) {
    push(references, r.client_id, { label: 'Pensions letter code', value: r.letter_code })
  }
  return { otherNames, people, references }
}

function searchable(row: ListRow, extras: Extras): SearchableClient {
  const refs: Array<{ label: string; value: string; display?: string }> = []
  if (row.company_number) refs.push({ label: 'Company number', value: row.company_number })
  if (row.utr) refs.push({ label: 'UTR', value: row.utr, display: formatUtr(row.utr) })
  if (row.ct_utr) refs.push({ label: 'Corporation Tax UTR', value: row.ct_utr, display: formatUtr(row.ct_utr) })
  if (row.vat_number) refs.push({ label: 'VAT number', value: row.vat_number, display: formatVatNumber(row.vat_number) })
  if (row.paye_ref) refs.push({ label: 'PAYE reference', value: row.paye_ref })
  if (row.accounts_office_ref) refs.push({ label: 'Accounts Office reference', value: row.accounts_office_ref })
  if (row.charity_number) refs.push({ label: 'Charity number', value: row.charity_number })
  refs.push(...(extras.references.get(row.id) ?? []))
  return {
    name: row.name,
    code: row.code,
    tradingName: row.trading_name,
    otherNames: (extras.otherNames.get(row.id) ?? []).map((n) => ({ name: n.name, label: OTHER_NAME_KIND_LABELS[n.kind] })),
    references: refs,
    people: extras.people.get(row.id) ?? []
  }
}

interface Scored {
  row: ListRow
  score: number
  matchedOn: string | null
}

function scoredRows(db: Db, rows: ListRow[], search: string): Scored[] {
  if (!search) return rows.map((row) => ({ row, score: 0, matchedOn: null }))
  const extras = searchExtras(db)
  const out: Scored[] = []
  for (const row of rows) {
    const m = matchClient(searchable(row, extras), search)
    if (m) out.push({ row, score: m.score, matchedOn: m.matchedOn })
  }
  return out
}

const isNoLonger = (r: ListRow): boolean => isNoLongerClient({ status: r.status, companyStatus: r.company_status })

const inView = (r: ListRow, view: ClientView): boolean => view === 'all' || (view === 'no_longer') === isNoLonger(r)

// ── Sorting ─────────────────────────────────────────────────────────────────

/** The same collation the screens' tables use, so a page reads in one order everywhere. */
const collator = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })
const STATUS_ORDER = new Map(CLIENT_STATUSES.map((s, i) => [s, i]))

/** The column being sorted on; ties fall back to the name, A to Z, whichever way the column runs. */
function primary(by: ClientSortKey): (a: Scored, b: Scored) => number {
  switch (by) {
    case 'relevance':
      return (a, b) => a.score - b.score
    case 'code':
      return (a, b) => collator.compare(a.row.code, b.row.code)
    case 'type':
      return (a, b) => collator.compare(CLIENT_TYPE_LABELS[a.row.type], CLIENT_TYPE_LABELS[b.row.type])
    case 'status':
      return (a, b) => (STATUS_ORDER.get(a.row.status) ?? 99) - (STATUS_ORDER.get(b.row.status) ?? 99)
    case 'assignee':
      return (a, b) => collator.compare(a.row.assignee_name ?? '', b.row.assignee_name ?? '')
    case 'yearEnd':
      return (a, b) => (a.row.year_end_month ?? 0) * 100 + (a.row.year_end_day ?? 0) - ((b.row.year_end_month ?? 0) * 100 + (b.row.year_end_day ?? 0))
    case 'updated':
      return (a, b) => (a.row.updated_at < b.row.updated_at ? -1 : a.row.updated_at > b.row.updated_at ? 1 : 0)
    case 'name':
    default:
      return (a, b) => collator.compare(a.row.name, b.row.name)
  }
}

/** Whether the row has nothing in the column (those stay at the end either way round). */
function emptyIn(by: ClientSortKey, s: Scored): boolean {
  if (by === 'assignee') return s.row.assignee_name === null
  if (by === 'yearEnd') return s.row.year_end_month === null
  return false
}

function sortRows(rows: Scored[], sort: ClientSort): Scored[] {
  const compare = primary(sort.by)
  const sign = sort.direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const aEmpty = emptyIn(sort.by, a)
    const bEmpty = emptyIn(sort.by, b)
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
    return sign * compare(a, b) || collator.compare(a.row.name, b.row.name) || collator.compare(a.row.code, b.row.code)
  })
}

function toItem(s: Scored): ClientListItem {
  const r = s.row
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    tradingName: r.trading_name,
    type: r.type,
    status: r.status,
    companyStatus: r.company_status,
    companyNumber: r.company_number,
    assignedTo: person(r.assigned_to, r.assignee_name),
    partner: person(r.partner_id, r.partner_name),
    yearEnd: yearEndOf(r),
    email: r.email,
    phone: r.phone,
    noLonger: noLongerLabel({ status: r.status, companyStatus: r.company_status }),
    matchedOn: s.matchedOn,
    updatedAt: r.updated_at
  }
}

// ── The channels ────────────────────────────────────────────────────────────

export function listClients(db: Db, actor: Actor, req: ClientListQuery | undefined): ClientListPage {
  const q = (req ?? {}) as Record<string, unknown>
  const search = queryText(q.search)
  const view = readView(q.view)
  const filters = readFilters(q)
  const sort = readSort(q.sort, search !== '')
  const pageSize = optionalInteger(q.pageSize, 'pageSize', 'The page size', { min: 1, max: MAX_PAGE_SIZE }) ?? DEFAULT_PAGE_SIZE
  const askedPage = optionalInteger(q.page, 'page', 'The page', { min: 1 }) ?? 1

  const matched = scoredRows(db, filteredRows(db, actor, filters), search)
  const counts: Record<ClientView, number> = { current: 0, no_longer: 0, all: matched.length }
  for (const m of matched) counts[isNoLonger(m.row) ? 'no_longer' : 'current'] += 1
  const inThisView = sortRows(
    matched.filter((m) => inView(m.row, view)),
    sort
  )
  const total = inThisView.length
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(askedPage, pages)
  const rows = inThisView.slice((page - 1) * pageSize, page * pageSize).map(toItem)
  return { rows, total, page, pageSize, pages, counts, sort }
}

/** Every client matching the list's search and filters in its view, for "tick every match". */
export function matchingClientIds(db: Db, actor: Actor, req: ClientIdsQuery | undefined): ClientIds {
  const q = (req ?? {}) as Record<string, unknown>
  const search = queryText(q.search)
  const view = readView(q.view)
  const matched = scoredRows(db, filteredRows(db, actor, readFilters(q)), search).filter((m) => inView(m.row, view))
  if (matched.length > MAX_BULK) {
    throw invalid(`That’s ${matched.length.toLocaleString('en-GB')} clients; tick at most ${MAX_BULK.toLocaleString('en-GB')} at a time. Narrow the list with a filter first.`, 'ids')
  }
  return { ids: sortRows(matched, { by: 'name', direction: 'asc' }).map((m) => m.row.id) }
}

export function clientFilterOptions(db: Db, actor: Actor): ClientFilterOptions {
  const people = db
    .prepare('SELECT id, name, role FROM users WHERE active = 1 AND password_hash IS NOT NULL ORDER BY name COLLATE NOCASE, id')
    .all() as ClientFilterOptions['people']
  const scope = clientScopeSql(actor, 'c')
  const services = db
    .prepare(
      `SELECT s.service AS key, count(DISTINCT s.client_id) AS clients
       FROM client_services s JOIN clients c ON c.id = s.client_id
       WHERE s.active = 1 AND ${scope.sql}
       GROUP BY s.service`
    )
    .all(...scope.params) as Array<{ key: string; clients: number }>
  const manager = roleAtLeast(actor.role, 'manager')
  return {
    people,
    partners: people.filter((p) => p.role === 'partner').map((p) => ({ id: p.id, name: p.name })),
    services: services.map((s) => ({ ...s, label: serviceLabel(s.key) })).sort((a, b) => collator.compare(a.label, b.label)),
    canAssign: manager,
    canImport: manager
  }
}

/**
 * Go to… and the client pickers: the best matches, current clients first,
 * each saying what matched when it wasn't the name or the code.
 */
export function searchClients(db: Db, actor: Actor, req: ClientSearchQuery | undefined): ClientSearchResult[] {
  const q = (req ?? {}) as Record<string, unknown>
  const search = queryText(q.query)
  if (!search) return []
  const limit = optionalInteger(q.limit, 'limit', 'The number of results', { min: 1, max: 50 }) ?? 8
  const excludeId = optionalInteger(q.excludeId, 'excludeId', 'The client', { min: 1 })
  const currentOnly = q.currentOnly === true
  const key = nameKey(search)
  const extras = searchExtras(db)
  const found: Array<Scored & { sameName: boolean }> = []
  for (const row of filteredRows(db, actor, { type: null, status: null, assignee: null, service: null })) {
    if (row.id === excludeId) continue
    if (currentOnly && isNoLonger(row)) continue
    const doc = searchable(row, extras)
    const m = matchClient(doc, search)
    if (!m) continue
    const sameName = key !== '' && (nameKey(row.name) === key || (doc.otherNames ?? []).some((n) => nameKey(n.name) === key) || (!!row.trading_name && nameKey(row.trading_name) === key))
    found.push({ row, score: m.score, matchedOn: m.matchedOn, sameName })
  }
  found.sort((a, b) => Number(isNoLonger(a.row)) - Number(isNoLonger(b.row)) || b.score - a.score || collator.compare(a.row.name, b.row.name))
  return found.slice(0, limit).map((f) => ({
    id: f.row.id,
    code: f.row.code,
    name: f.row.name,
    type: f.row.type,
    status: f.row.status,
    noLonger: noLongerLabel({ status: f.row.status, companyStatus: f.row.company_status }),
    matchedOn: f.matchedOn,
    sameName: f.sameName
  }))
}
