/**
 * The practice registers a person works on from the Client file — contacts,
 * deadlines (compliance periods) and the issues found in the data — and the
 * registers shown beside them. The rules, as plain functions over the database
 * and the acting person:
 *
 *   seeing      staff see their own clients' rows; partners and managers see all
 *   contacts    a name or an email address; one primary contact per client (making
 *               one primary makes the others not); "verified" identity has the date
 *               it was verified (today unless given)
 *   deadlines   added by hand with a kind, a due date and the period it is for. One
 *               marked filed has the date it was filed (today unless given) and
 *               closes; "not applicable" closes it too; opening it again clears the
 *               filed date. A due date from the client record is closed by recording
 *               a filed (or not applicable) period for that date, which takes it off
 *               every deadline list. Who a deadline is with is set by partners and
 *               managers.
 *   issues      staff work through their own clients' issues (in progress,
 *               resolved, open again); accepting a risk, and issues that aren't
 *               about a client, are for partners and managers
 *   audit       every change, with the previous values of what changed
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type {
  ClientAlias, ClientContact, ClientIncomeSource, ClientRelationship, CompliancePeriod, DataIssue, DataIssueQuery, DeadlineCompletion,
  FilingStatus, IdvStatus, IssueSeverity, IssueStatus, LookupValue, ObligationType, PayrollScheme, PayrollSchemeYear, PensionScheme,
  SaRegistration
} from '../../shared/types'
import { OBLIGATION_LABELS, obligationPhrase } from '../../shared/types'
import { auditChanges, auditRow, writeAudit, type Row } from '../access/audit'
import { canManage, clientForActor, idArg, refArg, staffClients, UserFacingError, where, type Actor, type SqlPart } from '../access/policy'
import { assigneeName } from './assignment'
import { dateOrNull, friendly, localDate, textOrNull } from './common'

const has = (input: object, key: string): boolean => Object.prototype.hasOwnProperty.call(input, key)
const asObject = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new UserFacingError('Nothing to save.')
  return input as Record<string, unknown>
}

// ── Contacts ─────────────────────────────────────────────────────────────────

const IDV_STATUSES: readonly IdvStatus[] = ['unknown', 'code_held', 'verified', 'not_required']
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^[0-9+()\-.\s]{6,40}$/

export function listContacts(db: Database, actor: Actor, clientRef: unknown): ClientContact[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare('SELECT * FROM client_contacts WHERE client_ref = ? ORDER BY is_primary DESC, name COLLATE NOCASE, id').all(client.ref) as ClientContact[]
}

/**
 * Adds a contact (with `client_ref`) or changes one (with `id`) — a
 * ContactInput from the screen. Values are checked when they change, so an odd
 * value from an import doesn't block an edit.
 */
export function saveContact(db: Database, actor: Actor, input: unknown, today: string = localDate()): ClientContact {
  const data = asObject(input)
  return db.transaction(() => {
    let before: Row | null = null
    let clientRef: string
    if (data.id !== undefined && data.id !== null) {
      const id = idArg(data.id, 'contact')
      before = (db.prepare('SELECT * FROM client_contacts WHERE id = ?').get(id) as Row | undefined) ?? null
      if (!before) throw new UserFacingError('That contact no longer exists.')
      clientRef = clientForActor(db, before.client_ref as string, actor).ref as string
    } else {
      clientRef = clientForActor(db, refArg(data.client_ref), actor).ref as string
    }
    const changed = (key: string): boolean => has(data, key) && (before === null || (data[key] ?? null) !== (before[key] ?? null))
    const values: Row = {}
    const text = (key: string, label: string, max: number): void => {
      if (changed(key)) values[key] = textOrNull(data[key], label, max)
    }
    text('title', 'The title', 20)
    text('name', 'The name', 200)
    text('role', 'The role', 120)
    text('notes', 'The notes', 2000)
    if (changed('contact_type')) values.contact_type = textOrNull(data.contact_type, 'The kind of contact', 40) ?? 'other'
    if (changed('email')) {
      const email = textOrNull(data.email, 'The email address', 254)
      if (email && !EMAIL.test(email)) throw new UserFacingError('That email address doesn’t look right. It should be like name@example.co.uk.')
      values.email = email
    }
    if (changed('phone')) {
      const phone = textOrNull(data.phone, 'The phone number', 40)
      if (phone && !PHONE.test(phone)) throw new UserFacingError('A phone number has digits, spaces and + ( ) - only.')
      values.phone = phone
    }
    if (changed('ch_personal_code')) {
      const code = textOrNull(data.ch_personal_code, 'The Companies House personal code', 30)
      const compact = code ? code.replace(/[\s-]+/g, '').toUpperCase() : null
      if (compact && !/^[A-Z0-9]{6,20}$/.test(compact)) throw new UserFacingError('A Companies House personal code is letters and digits.')
      values.ch_personal_code = compact
    }
    if (has(data, 'is_primary')) {
      const v = data.is_primary
      values.is_primary = v === true || v === 1 || v === '1' ? 1 : 0
    }
    if (changed('idv_status')) {
      const status = (data.idv_status ?? 'unknown') as IdvStatus
      if (!IDV_STATUSES.includes(status)) throw new UserFacingError('Choose where their identity verification stands from the list.')
      values.idv_status = status
    }
    if (changed('idv_verified_on')) {
      values.idv_verified_on = dateOrNull(data.idv_verified_on, 'The date their identity was verified')
      if (typeof values.idv_verified_on === 'string' && values.idv_verified_on > today) throw new UserFacingError('The date their identity was verified is in the future.')
    }
    const will = (key: string): unknown => (has(values, key) ? values[key] : (before?.[key] ?? null))
    // Verified means verified on a date; otherwise there is no such date.
    if (will('idv_status') === 'verified') {
      if (!will('idv_verified_on')) values.idv_verified_on = today
    } else if (has(values, 'idv_status') && !has(values, 'idv_verified_on')) {
      values.idv_verified_on = null
    }
    if (!will('name') && !will('email')) throw new UserFacingError('Give the contact a name or an email address.')

    // One primary contact per client: this one takes over, and the change to the other is recorded too.
    if (values.is_primary === 1) {
      const others = db.prepare('SELECT * FROM client_contacts WHERE client_ref = ? AND is_primary = 1 AND id <> ?').all(clientRef, before?.id ?? 0) as Row[]
      for (const other of others) {
        db.prepare("UPDATE client_contacts SET is_primary = 0, updated_at = datetime('now') WHERE id = ?").run(other.id)
        writeAudit(db, actor, 'Updated contact', 'client_contacts', other.id as number,
          { client_ref: clientRef, name: other.name, is_primary: 1 }, { client_ref: clientRef, name: other.name, is_primary: 0 })
      }
    }

    let id: number
    try {
      if (before) {
        id = before.id as number
        const cols = Object.keys(values).filter((c) => (values[c] ?? null) !== (before![c] ?? null))
        if (cols.length) {
          db.prepare(`UPDATE client_contacts SET ${cols.map((c) => `"${c}" = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...cols.map((c) => values[c]), id)
        }
      } else {
        const row: Row = { client_ref: clientRef, contact_type: 'other', idv_status: 'unknown', ...values }
        const cols = Object.keys(row)
        id = Number(db.prepare(`INSERT INTO client_contacts (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c])).lastInsertRowid)
      }
    } catch (err) {
      friendly(err, 'client_contacts')
    }
    const after = db.prepare('SELECT * FROM client_contacts WHERE id = ?').get(id) as Row
    if (!before) writeAudit(db, actor, 'Added contact', 'client_contacts', id, null, auditRow('client_contacts', after))
    else {
      const diff = auditChanges('client_contacts', before, after, ['client_ref', 'name'])
      if (diff) writeAudit(db, actor, 'Updated contact', 'client_contacts', id, diff.before, diff.after)
    }
    return after as unknown as ClientContact
  })()
}

export function deleteContact(db: Database, actor: Actor, id: unknown): void {
  const rowId = idArg(id, 'contact')
  db.transaction(() => {
    const before = db.prepare('SELECT * FROM client_contacts WHERE id = ?').get(rowId) as Row | undefined
    if (!before) throw new UserFacingError('That contact no longer exists.')
    clientForActor(db, before.client_ref as string, actor)
    // Its own extra fields go with it; a payroll scheme naming it as the payroll contact is unlinked (ON DELETE SET NULL).
    db.prepare("DELETE FROM custom_field_values WHERE entity_table = 'client_contacts' AND entity_id = ?").run(rowId)
    db.prepare('DELETE FROM client_contacts WHERE id = ?').run(rowId)
    writeAudit(db, actor, 'Removed contact', 'client_contacts', rowId, auditRow('client_contacts', before), null)
  })()
}

// ── Deadlines (compliance periods) ───────────────────────────────────────────

const FILING_STATUSES: readonly FilingStatus[] = [
  'not_started', 'information_requested', 'records_received', 'in_progress', 'awaiting_approval', 'filed', 'not_applicable', 'unknown'
]
const CLOSED: readonly FilingStatus[] = ['filed', 'not_applicable']
const TAX_YEAR = /^(\d{4})[-/](\d{2}|\d{4})$/

/** "2025/26", "2025-2026" → "2025-26"; refuses years that don't follow on. */
export function taxYearOrNull(value: unknown): string | null {
  const text = textOrNull(value, 'The tax year', 20)
  if (!text) return null
  const m = TAX_YEAR.exec(text)
  if (!m) throw new UserFacingError('Write the tax year like 2025-26.')
  const start = Number(m[1])
  const end = m[2].length === 2 ? Number(`${String(start).slice(0, 2)}${m[2]}`) : Number(m[2])
  if (end !== start + 1) throw new UserFacingError('A tax year runs from one year into the next, like 2025-26.')
  return `${start}-${String(end).slice(2)}`
}

export function listPeriods(db: Database, actor: Actor, clientRef: unknown, includeArchived = false): CompliancePeriod[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare(`SELECT * FROM compliance_periods WHERE client_ref = ? AND (archived = 0 OR ? = 1)
      ORDER BY CASE WHEN filed_date IS NULL AND status NOT IN ('filed', 'not_applicable') THEN 0 ELSE 1 END,
               COALESCE(due_date, period_end) DESC, obligation`).all(client.ref, includeArchived ? 1 : 0) as CompliancePeriod[]
}

/** The key that keeps one period of one obligation unique for a client, as the import writes it. */
const periodKeyFor = (periodEnd: string | null, taxYear: string | null, dueDate: string | null): string | null =>
  periodEnd ?? taxYear ?? (dueDate ? `due:${dueDate}` : null)

/**
 * Adds a deadline (with `client_ref` and `obligation`) or changes one (with
 * `id`) — a PeriodInput from the screen. Filed and not-applicable deadlines are
 * closed; the filed date and the status always agree.
 */
export function savePeriod(db: Database, actor: Actor, input: unknown, today: string = localDate()): CompliancePeriod {
  const data = asObject(input)
  return db.transaction(() => {
    let before: Row | null = null
    let clientRef: string
    if (data.id !== undefined && data.id !== null) {
      const id = idArg(data.id, 'deadline')
      before = (db.prepare('SELECT * FROM compliance_periods WHERE id = ?').get(id) as Row | undefined) ?? null
      if (!before) throw new UserFacingError('That deadline no longer exists.')
      clientRef = clientForActor(db, before.client_ref as string, actor).ref as string
    } else {
      clientRef = clientForActor(db, refArg(data.client_ref), actor).ref as string
    }
    const changed = (key: string): boolean => has(data, key) && (before === null || (data[key] ?? null) !== (before[key] ?? null))
    const values: Row = {}

    if (before === null) {
      const obligation = data.obligation as ObligationType
      if (typeof obligation !== 'string' || !(obligation in OBLIGATION_LABELS)) throw new UserFacingError('Choose the kind of deadline.')
      values.obligation = obligation
    }
    if (changed('due_date')) {
      values.due_date = dateOrNull(data.due_date, 'The due date')
      if (!values.due_date) throw new UserFacingError('Choose the due date.')
      values.due_date_basis = 'manual'
    }
    if (changed('period_start')) values.period_start = dateOrNull(data.period_start, 'The start of the period')
    if (changed('period_end')) values.period_end = dateOrNull(data.period_end, 'The end of the period')
    if (changed('tax_year')) values.tax_year = taxYearOrNull(data.tax_year)
    if (changed('reference')) values.reference = textOrNull(data.reference, 'The reference', 120)
    if (changed('notes')) values.notes = textOrNull(data.notes, 'The notes', 2000)
    if (changed('status')) {
      const status = data.status as FilingStatus
      if (!FILING_STATUSES.includes(status)) throw new UserFacingError('Choose where the deadline stands from the list.')
      values.status = status
    }
    if (changed('filed_date')) {
      values.filed_date = dateOrNull(data.filed_date, 'The date filed')
      if (typeof values.filed_date === 'string' && values.filed_date > today) throw new UserFacingError('The date filed is in the future.')
    }
    // Who it is with: partners and managers decide, and it is someone with an account.
    if (changed('assigned_to') && String(data.assigned_to ?? '').trim() !== String(before?.assigned_to ?? '').trim()) {
      if (!canManage(actor)) throw new UserFacingError('Only partners and managers can change who a deadline is with.')
      values.assigned_to = assigneeName(db, data.assigned_to)
    }

    const will = (key: string): unknown => (has(values, key) ? values[key] : (before?.[key] ?? null))
    // A filed date means it was filed; filed means filed on a date; opened again, the date goes.
    if (has(values, 'filed_date') && values.filed_date && !has(values, 'status')) values.status = 'filed'
    if (will('status') === 'filed' && !will('filed_date')) values.filed_date = today
    if (has(values, 'status') && will('status') !== 'filed' && !(has(values, 'filed_date') && values.filed_date)) values.filed_date = null
    if (will('status') !== 'filed' && will('filed_date')) values.status = 'filed'

    if (changed('period_start') || changed('period_end')) {
      const from = will('period_start')
      const to = will('period_end')
      if (typeof from === 'string' && typeof to === 'string' && to < from) throw new UserFacingError('The period ends before it starts.')
    }

    let id: number
    try {
      if (before) {
        id = before.id as number
        const cols = Object.keys(values).filter((c) => (values[c] ?? null) !== (before![c] ?? null))
        if (cols.length) {
          db.prepare(`UPDATE compliance_periods SET ${cols.map((c) => `"${c}" = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...cols.map((c) => values[c]), id)
        }
      } else {
        if (!values.due_date) throw new UserFacingError('Choose the due date.')
        const key = periodKeyFor((values.period_end as string | null) ?? null, (values.tax_year as string | null) ?? null, values.due_date as string)
        const clash = db.prepare('SELECT 1 FROM compliance_periods WHERE client_ref = ? AND obligation = ? AND period_key = ?').get(clientRef, values.obligation, key)
        if (clash) throw new UserFacingError(`This client already has a ${obligationPhrase(values.obligation as ObligationType)} deadline for that period.`)
        const row: Row = { client_ref: clientRef, period_key: key, status: 'not_started', ...values }
        const cols = Object.keys(row)
        id = Number(db.prepare(`INSERT INTO compliance_periods (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c])).lastInsertRowid)
      }
    } catch (err) {
      friendly(err, 'compliance_periods')
    }
    const after = db.prepare('SELECT * FROM compliance_periods WHERE id = ?').get(id) as Row
    if (!before) writeAudit(db, actor, 'Added deadline', 'compliance_periods', id, null, auditRow('compliance_periods', after))
    else {
      const diff = auditChanges('compliance_periods', before, after, ['client_ref', 'obligation', 'period_key'])
      if (diff) writeAudit(db, actor, closingAction(before, after), 'compliance_periods', id, diff.before, diff.after)
    }
    return after as unknown as CompliancePeriod
  })()
}

/** "Marked deadline filed", "Opened deadline again" or "Updated deadline", for the audit log. */
function closingAction(before: Row, after: Row): string {
  const wasClosed = CLOSED.includes(before.status as FilingStatus)
  const isClosed = CLOSED.includes(after.status as FilingStatus)
  if (!wasClosed && after.status === 'filed') return 'Marked deadline filed'
  if (!wasClosed && after.status === 'not_applicable') return 'Marked deadline not applicable'
  if (wasClosed && !isClosed) return 'Opened deadline again'
  return 'Updated deadline'
}

/** The client record's due-date columns, by obligation (as records/deadlines.ts reads them). */
const CLIENT_DUE_COLUMNS: Readonly<Partial<Record<ObligationType, string>>> = {
  annual_accounts: 'accounts_due',
  ct600: 'ct_next_due',
  confirmation_statement: 'conf_stmt_due',
  vat_return: 'vat_due',
  self_assessment: 'next_sa_due'
}

/**
 * Closes a deadline from the open-deadline list, whichever list it came from:
 * a register period ('p12') is marked filed or not applicable; a due date on
 * the client record ('c4-vat_return') gets a closed period for that date, so it
 * leaves every list and the record itself is left as it is.
 */
export function completeDeadline(db: Database, actor: Actor, input: unknown, today: string = localDate()): void {
  const data = asObject(input) as Partial<DeadlineCompletion>
  const outcome = data.outcome
  if (outcome !== 'filed' && outcome !== 'not_applicable') throw new UserFacingError('Choose whether it was filed or isn’t needed.')
  const filedDate = outcome === 'filed' ? (dateOrNull(data.filedDate, 'The date filed') ?? today) : null
  if (filedDate && filedDate > today) throw new UserFacingError('The date filed is in the future.')
  const reference = textOrNull(data.reference, 'The reference', 120)
  const key = typeof data.key === 'string' ? data.key : ''

  const period = /^p(\d+)$/.exec(key)
  if (period) {
    const before = db.prepare('SELECT status, filed_date FROM compliance_periods WHERE id = ?').get(Number(period[1])) as Row | undefined
    if (!before) throw new UserFacingError('That deadline no longer exists.')
    if (CLOSED.includes(before.status as FilingStatus) || before.filed_date) throw new UserFacingError('That deadline is already closed.')
    savePeriod(db, actor, { id: Number(period[1]), status: outcome, filed_date: filedDate, ...(reference ? { reference } : {}) }, today)
    return
  }

  const fromClient = /^c(\d+)-([a-z_0-9]+)$/.exec(key)
  if (!fromClient) throw new UserFacingError('That isn’t a deadline from the list.')
  const obligation = fromClient[2] as ObligationType
  const column = CLIENT_DUE_COLUMNS[obligation]
  if (!column) throw new UserFacingError('That isn’t a deadline from the list.')
  const client = db.prepare(`SELECT id, ref, client_name, assigned_to, ${column} AS due FROM clients WHERE id = ?`).get(Number(fromClient[1])) as
    | { id: number; ref: string | null; client_name: string; assigned_to: string | null; due: string | null }
    | undefined
  if (!client || !client.ref) throw new UserFacingError('That client no longer exists.')
  clientForActor(db, client.ref, actor)
  const due = typeof client.due === 'string' ? client.due.slice(0, 10) : null
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new UserFacingError('That client’s record no longer has this due date.')
  db.transaction(() => {
    const existing = db.prepare('SELECT id FROM compliance_periods WHERE client_ref = ? AND obligation = ? AND period_key = ?').get(client.ref, obligation, `due:${due}`) as
      | { id: number }
      | undefined
    if (existing) {
      savePeriod(db, actor, { id: existing.id, status: outcome, filed_date: filedDate, ...(reference ? { reference } : {}) }, today)
      return
    }
    const row: Row = {
      client_ref: client.ref, obligation, period_key: `due:${due}`, due_date: due, due_date_basis: 'source', status: outcome,
      filed_date: filedDate, reference, notes: 'Closed from the due date on the client record.'
    }
    const cols = Object.keys(row)
    let id: number
    try {
      id = Number(db.prepare(`INSERT INTO compliance_periods (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c])).lastInsertRowid)
    } catch (err) {
      friendly(err, 'compliance_periods')
    }
    const after = db.prepare('SELECT * FROM compliance_periods WHERE id = ?').get(id) as Row
    writeAudit(db, actor, outcome === 'filed' ? 'Marked deadline filed' : 'Marked deadline not applicable', 'compliance_periods', id, null, auditRow('compliance_periods', after))
  })()
}

// ── Issues found in the data ─────────────────────────────────────────────────

const ISSUE_STATUSES: readonly IssueStatus[] = ['open', 'in_progress', 'resolved', 'accepted_risk']
const SEVERITIES: readonly IssueSeverity[] = ['high', 'medium', 'low']

const clampInt = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.trunc(v))) : fallback

export function listIssues(db: Database, actor: Actor, query?: unknown): DataIssue[] {
  const q = (query && typeof query === 'object' ? query : {}) as DataIssueQuery
  const parts: SqlPart[] = [staffClients(actor, 'client_ref')]
  if (q.clientRef !== undefined) {
    const client = clientForActor(db, refArg(q.clientRef), actor)
    parts.push({ sql: 'client_ref = ?', params: [client.ref] })
  }
  if (q.status === 'unresolved') parts.push({ sql: "status IN ('open', 'in_progress')", params: [] })
  else if (q.status !== undefined) {
    if (!ISSUE_STATUSES.includes(q.status)) throw new UserFacingError('Unknown issue status.')
    parts.push({ sql: 'status = ?', params: [q.status] })
  }
  if (q.severity !== undefined) {
    if (!SEVERITIES.includes(q.severity)) throw new UserFacingError('Unknown severity.')
    parts.push({ sql: 'severity = ?', params: [q.severity] })
  }
  const w = where(...parts)
  return db.prepare(`SELECT * FROM data_issues${w.sql}
      ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
               CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at DESC, id DESC
      LIMIT ?`).all(...w.params, clampInt(q.limit, 500, 1, 5000)) as DataIssue[]
}

/** Moves an issue along. Closing it records who closed it and when; opening it again clears that. */
export function setIssueStatus(db: Database, actor: Actor, id: unknown, status: unknown): DataIssue {
  const rowId = idArg(id, 'issue')
  if (typeof status !== 'string' || !ISSUE_STATUSES.includes(status as IssueStatus)) throw new UserFacingError('Choose where the issue stands from the list.')
  return db.transaction(() => {
    const before = db.prepare('SELECT * FROM data_issues WHERE id = ?').get(rowId) as Row | undefined
    if (!before) throw new UserFacingError('That issue no longer exists.')
    if (typeof before.client_ref === 'string' && before.client_ref) clientForActor(db, before.client_ref, actor)
    else if (!canManage(actor)) throw new UserFacingError('Only partners and managers can work on issues that aren’t about a client.')
    if (status === 'accepted_risk' && !canManage(actor)) throw new UserFacingError('Only partners and managers can accept a risk.')
    if (before.status === status) return before as unknown as DataIssue
    const closing = status === 'resolved' || status === 'accepted_risk'
    db.prepare(`UPDATE data_issues SET status = ?,
        resolved_at = CASE WHEN ? THEN datetime('now') ELSE NULL END,
        resolved_by = CASE WHEN ? THEN ? ELSE NULL END,
        updated_at = datetime('now')
      WHERE id = ?`).run(status, closing ? 1 : 0, closing ? 1 : 0, actor.name, rowId)
    const after = db.prepare('SELECT * FROM data_issues WHERE id = ?').get(rowId) as Row
    const diff = auditChanges('data_issues', before, after, ['client_ref', 'issue_key'])
    if (diff) writeAudit(db, actor, 'Updated data issue status', 'data_issues', rowId, diff.before, diff.after)
    return after as unknown as DataIssue
  })()
}

// ── Registers changed in client-registers.ts ─────────────────────────────────

export function listPayrollSchemes(db: Database, actor: Actor, clientRef: unknown): PayrollScheme[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  const schemes = db.prepare('SELECT * FROM payroll_schemes WHERE client_ref = ? ORDER BY scheme_status, paye_reference').all(client.ref) as Array<Omit<PayrollScheme, 'years'>>
  const years = db.prepare(`SELECT y.* FROM payroll_scheme_years y JOIN payroll_schemes s ON s.id = y.scheme_id
      WHERE s.client_ref = ? ORDER BY y.tax_year DESC`).all(client.ref) as PayrollSchemeYear[]
  return schemes.map((s) => ({ ...s, years: years.filter((y) => y.scheme_id === s.id) }))
}

export function listPensionSchemes(db: Database, actor: Actor, clientRef: unknown): PensionScheme[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare('SELECT * FROM pension_schemes WHERE client_ref = ? ORDER BY duties_start_date').all(client.ref) as PensionScheme[]
}

export function saRegistration(db: Database, actor: Actor, clientRef: unknown): SaRegistration | null {
  const client = clientForActor(db, refArg(clientRef), actor)
  const reg = db.prepare('SELECT * FROM sa_registrations WHERE client_ref = ?').get(client.ref) as Omit<SaRegistration, 'income_sources'> | undefined
  if (!reg) return null
  const income = db.prepare('SELECT * FROM client_income_sources WHERE client_ref = ? ORDER BY active DESC, source_type, detail').all(client.ref) as ClientIncomeSource[]
  return { ...reg, income_sources: income }
}

/** What the client earns from, current ones first. Kept per client, with or without a Self Assessment registration. */
export function listIncomeSources(db: Database, actor: Actor, clientRef: unknown): ClientIncomeSource[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare('SELECT * FROM client_income_sources WHERE client_ref = ? ORDER BY active DESC, source_type, detail').all(client.ref) as ClientIncomeSource[]
}

/** Links to other clients. Staff don't see the names of clients that aren't theirs. */
export function listRelationships(db: Database, actor: Actor, clientRef: unknown): ClientRelationship[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  const staff = actor.role === 'staff' ? 1 : 0
  return db.prepare(`
    SELECT rel.id, rel.from_client_ref, rel.to_client_ref, rel.relationship_type, rel.basis,
           CASE WHEN rel.from_client_ref = ? THEN 'outgoing' ELSE 'incoming' END AS direction,
           CASE WHEN ? = 0 OR other.assigned_to = ? THEN other.client_name ELSE NULL END AS other_client_name
      FROM client_relationships rel
      LEFT JOIN clients other ON other.ref = CASE WHEN rel.from_client_ref = ? THEN rel.to_client_ref ELSE rel.from_client_ref END
     WHERE rel.from_client_ref = ? OR rel.to_client_ref = ?
     ORDER BY other_client_name`).all(client.ref, staff, actor.name, client.ref, client.ref, client.ref) as ClientRelationship[]
}

export function listAliases(db: Database, actor: Actor, clientRef: unknown): ClientAlias[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare('SELECT id, client_ref, alias, alias_type FROM client_aliases WHERE client_ref = ? ORDER BY alias').all(client.ref) as ClientAlias[]
}

/** One of the practice's lists (contact types, relationship types…), in order. */
export function lookups(db: Database, listKey: unknown): LookupValue[] {
  if (typeof listKey !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(listKey)) throw new UserFacingError('That isn’t one of the practice’s lists.')
  return db.prepare('SELECT * FROM lookup_values WHERE list_key = ? AND active = 1 ORDER BY sort_order, label').all(listKey) as LookupValue[]
}
