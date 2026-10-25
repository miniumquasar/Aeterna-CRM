/**
 * Records held for clients — tasks, HMRC submissions, work in progress,
 * interactions, invoices and AML checks — one set of rules for all of them.
 *
 *   seeing     staff see the records of the clients assigned to them, and tasks
 *              assigned to them; partners and managers see everything
 *   adding     staff add records only for their own clients; a task with no client
 *              is the person's own (assigned to them unless they say otherwise)
 *   changing   the same scope; moving a record to another client needs access to both
 *   checking   each kind checks its own values before anything is saved — dates are
 *              real dates, text is a sensible length, choices come from the list,
 *              a person named is someone with an account — and fills in what the
 *              app decides rather than the screen: the date and person on a new
 *              call note or HMRC submission, the date an invoice was paid
 *   invoices   an invoice number is used once; the due date is not before the
 *              invoice date; an invoice with money received against it stays with
 *              its client; a new invoice with no number gets the next in sequence
 *   deleting   invoices, HMRC submissions and work in progress are records the
 *              practice must keep: only a partner deletes them
 *   names      a record's copy of the client name is taken from the client record,
 *              never from the screen, and shown from it when listing
 *   audit      every change, with the previous values of what changed
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { auditChanges, auditRow, writeAudit, type Row } from '../access/audit'
import { clientForActor, idArg, isRetained, requirePartner, staffClients, UserFacingError, where, type Actor, type SqlPart } from '../access/policy'
import { assigneeName } from './assignment'
import { checkMoney, clientName, columnsOf, dateOrNull, friendly, localDate, pickColumns, textOrNull } from './common'

export type WorkTable = 'tasks' | 'hmrc_submissions' | 'wip_items' | 'interactions' | 'payments'

/** What a kind's check works on. */
export interface WorkCheck {
  db: Database
  actor: Actor
  /** What will be saved, tidied in place. */
  values: Row
  /** The saved row when changing one; null when adding. */
  before: Row | null
  /** Today on this PC, YYYY-MM-DD. */
  today: string
}

export interface WorkSpec {
  table: WorkTable
  /** "task", "invoice" — for messages and the audit log. */
  noun: string
  order: string
  /** Columns holding whole pence. */
  money?: readonly string[]
  /** Checks and tidies this kind's values, and fills in what the app decides. */
  check?: (c: WorkCheck) => void
}

// ── Checking values ──────────────────────────────────────────────────────────

const has = (values: Row, column: string): boolean => Object.prototype.hasOwnProperty.call(values, column)

/** Whether the save changes this column: it is given, and differs from what is saved. */
const changes = (c: WorkCheck, column: string): boolean =>
  has(c.values, column) && (c.before === null || (c.values[column] ?? null) !== (c.before[column] ?? null))

/** The column as it will be after the save. */
const willBe = (c: WorkCheck, column: string): unknown => (has(c.values, column) ? c.values[column] : (c.before?.[column] ?? null))

function tidyText(c: WorkCheck, column: string, label: string, max: number): void {
  if (has(c.values, column)) c.values[column] = textOrNull(c.values[column], label, max)
}

function tidyDate(c: WorkCheck, column: string, label: string): void {
  if (has(c.values, column)) c.values[column] = dateOrNull(c.values[column], label)
}

/** A yes/no column: 1 or 0 (an empty value is no). */
function tidyFlag(c: WorkCheck, column: string, label: string): void {
  if (!has(c.values, column)) return
  const v = c.values[column]
  if (v === null || v === '' || v === 0 || v === '0') c.values[column] = 0
  else if (v === 1 || v === '1') c.values[column] = 1
  else throw new UserFacingError(`${label} is either yes or no.`)
}

function oneOf<T extends string>(c: WorkCheck, column: string, allowed: readonly T[], message: string): void {
  if (!has(c.values, column)) return
  const v = c.values[column]
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new UserFacingError(message)
}

/** A person named on a record must have an account here (checked only when it changes, so older names stay). */
function tidyPerson(c: WorkCheck, column: string): void {
  if (changes(c, column)) c.values[column] = assigneeName(c.db, c.values[column])
}

function notInFuture(c: WorkCheck, column: string, label: string): void {
  const v = c.values[column]
  if (changes(c, column) && typeof v === 'string' && v > c.today) throw new UserFacingError(`${label} is in the future.`)
}

const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const

function checkTask(c: WorkCheck): void {
  tidyText(c, 'description', 'The task', 500)
  if (has(c.values, 'description') && !c.values.description) throw new UserFacingError('Describe the task.')
  tidyDate(c, 'due_date', 'The due date')
  if (has(c.values, 'due_date') && !c.values.due_date) throw new UserFacingError('Choose the date the task is due.')
  oneOf(c, 'priority', TASK_PRIORITIES, 'Choose the priority from the list.')
  oneOf(c, 'status', TASK_STATUSES, 'Choose the task’s status from the list.')
  tidyText(c, 'category', 'The category', 60)
  tidyText(c, 'notes', 'The notes', 4000)
  tidyPerson(c, 'assigned_to')
}

function checkSubmission(c: WorkCheck): void {
  tidyText(c, 'submission_type', 'What was submitted', 40)
  if (has(c.values, 'submission_type') && !c.values.submission_type) throw new UserFacingError('Choose what was submitted.')
  tidyDate(c, 'date_submitted', 'The date submitted')
  notInFuture(c, 'date_submitted', 'The date submitted')
  tidyText(c, 'tax_year', 'The tax year', 20)
  tidyText(c, 'filed_period', 'The period', 60)
  tidyText(c, 'submitted_by', 'Who submitted it', 200)
  tidyText(c, 'method', 'How it was submitted', 60)
  tidyText(c, 'reference_no', 'The reference', 120)
  tidyText(c, 'submission_ref', 'The submission reference', 120)
  tidyText(c, 'acknowledgement', 'The acknowledgement', 300)
  tidyText(c, 'outcome', 'The outcome', 40)
  tidyText(c, 'hmrc_response', 'HMRC’s response', 4000)
  tidyText(c, 'notes', 'The notes', 4000)
  if (c.before === null) {
    // A submission logged without a date was made today, by the person logging it.
    if (!c.values.date_submitted) c.values.date_submitted = c.today
    if (!c.values.submitted_by) c.values.submitted_by = c.actor.name
  }
}

function checkWip(c: WorkCheck): void {
  tidyText(c, 'type', 'The kind of work', 120)
  tidyText(c, 'status', 'The status', 40)
  tidyDate(c, 'deadline', 'The deadline')
  tidyDate(c, 'due_date', 'The due date')
  tidyText(c, 'phone', 'The phone number', 40)
  tidyText(c, 'email', 'The email address', 200)
  tidyText(c, 'services', 'The services', 300)
  tidyText(c, 'sa_status', 'The Self Assessment status', 60)
  tidyText(c, 'notes', 'The notes', 4000)
  tidyPerson(c, 'assigned_to')
  if (c.before === null && !c.values.status) c.values.status = 'Not Started'
}

function checkInteraction(c: WorkCheck): void {
  tidyDate(c, 'date', 'The date')
  tidyDate(c, 'followup_date', 'The follow-up date')
  tidyText(c, 'type', 'The kind of contact', 40)
  tidyText(c, 'contact_method', 'How you were in touch', 40)
  tidyText(c, 'summary', 'The note', 4000)
  if (has(c.values, 'summary') && !c.values.summary) throw new UserFacingError('Write what was said or agreed.')
  tidyText(c, 'staff_member', 'Who it was', 200)
  tidyFlag(c, 'followup_done', 'Whether the follow-up is done')
  if (c.before === null) {
    // A note logged without a date is about today, by the person logging it.
    if (!c.values.date) c.values.date = c.today
    if (!c.values.staff_member) c.values.staff_member = c.actor.name
  } else if (has(c.values, 'date') && !c.values.date) {
    throw new UserFacingError('Choose the date.')
  }
  // Taking the follow-up date away leaves nothing to do.
  if (changes(c, 'followup_date') && !c.values.followup_date && !has(c.values, 'followup_done')) c.values.followup_done = 0
}

const INVOICE_STATUSES = ['pending', 'paid', 'overdue', 'cancelled'] as const
const sameNumber = (a: unknown, b: unknown): boolean => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

/**
 * The number after the latest invoice's: "INV-0042" → "INV-0043", keeping the
 * prefix and the width. "INV-0001" when there is nothing to follow.
 */
export function nextInvoiceNumber(db: Database): string {
  const taken = db.prepare('SELECT 1 FROM payments WHERE lower(trim(invoice_no)) = lower(?)')
  const latest = db.prepare("SELECT invoice_no FROM payments WHERE invoice_no GLOB '*[0-9]' ORDER BY id DESC LIMIT 1").get() as { invoice_no: string } | undefined
  const m = latest ? /^(.*?)(\d+)$/.exec(latest.invoice_no.trim()) : null
  const prefix = m ? m[1] : 'INV-'
  const width = m ? m[2].length : 4
  let n = m ? Number(m[2]) + 1 : 1
  for (;;) {
    const candidate = `${prefix}${String(n).padStart(width, '0')}`
    if (!taken.get(candidate)) return candidate
    n += 1
  }
}

function checkInvoice(c: WorkCheck): void {
  const { db, values, before } = c
  tidyText(c, 'invoice_no', 'The invoice number', 60)
  tidyDate(c, 'invoice_date', 'The invoice date')
  tidyDate(c, 'due_date', 'The due date')
  tidyDate(c, 'paid_date', 'The date paid')
  tidyText(c, 'payment_method', 'How it was paid', 60)
  tidyText(c, 'notes', 'The notes', 4000)
  if (has(values, 'status')) {
    if (values.status === null || values.status === '') values.status = 'pending'
    oneOf(c, 'status', INVOICE_STATUSES, 'Choose whether the invoice is open, paid or cancelled.')
  }

  if (before === null) {
    if (values.amount_pence === null || values.amount_pence === undefined) throw new UserFacingError('Enter the invoice amount.')
    if (!values.invoice_date) values.invoice_date = c.today
    if (!values.status) values.status = 'pending'
    if (!values.invoice_no) values.invoice_no = nextInvoiceNumber(db)
  } else if (has(values, 'amount_pence') && values.amount_pence === null) {
    throw new UserFacingError('Enter the invoice amount.')
  }

  // One invoice per number (checked when the number changes, so older duplicates can still be edited).
  if (values.invoice_no && (before === null || !sameNumber(values.invoice_no, before.invoice_no))) {
    const clash = db.prepare('SELECT 1 FROM payments WHERE lower(trim(invoice_no)) = lower(?) AND id <> ?').get(values.invoice_no, before?.id ?? 0)
    if (clash) throw new UserFacingError(`Invoice number ${values.invoice_no} is already used by another invoice.`)
  }

  if (changes(c, 'invoice_date') || changes(c, 'due_date')) {
    const issued = willBe(c, 'invoice_date')
    const due = willBe(c, 'due_date')
    if (typeof issued === 'string' && typeof due === 'string' && due < issued) throw new UserFacingError('The due date is before the invoice date.')
  }

  // Paid means paid on a date: today unless one is given. Open or cancelled again, the date goes.
  if (willBe(c, 'status') === 'paid') {
    if (!willBe(c, 'paid_date')) values.paid_date = c.today
  } else if (changes(c, 'status') && !has(values, 'paid_date')) {
    values.paid_date = null
  }
  notInFuture(c, 'paid_date', 'The date paid')

  // Receipts are linked to an invoice of their own client; moving it would break that.
  if (before !== null && changes(c, 'client_ref')) {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM payment_receipts WHERE payment_id = ?').get(before.id) as { n: number }
    if (n > 0) throw new UserFacingError('Money received has been recorded against this invoice, so it stays with its client.')
  }
}

export const WORK: Readonly<Record<'tasks' | 'hmrc' | 'wip' | 'interactions' | 'payments', WorkSpec>> = {
  tasks: { table: 'tasks', noun: 'task', order: 't.due_date ASC, t.id DESC', check: checkTask },
  hmrc: { table: 'hmrc_submissions', noun: 'HMRC submission', order: 'COALESCE(t.date_submitted, t.created_at) DESC, t.id DESC', check: checkSubmission },
  wip: { table: 'wip_items', noun: 'work-in-progress item', order: 't.id DESC', check: checkWip },
  interactions: { table: 'interactions', noun: 'interaction', order: 't.date DESC, t.id DESC', check: checkInteraction },
  payments: { table: 'payments', noun: 'invoice', order: 't.id DESC', money: ['amount_pence', 'vat_pence'], check: checkInvoice }
}

// ── Seeing and changing ──────────────────────────────────────────────────────

/** Rows the person may see: their clients' records, and (tasks) anything assigned to them. */
function scope(spec: WorkSpec, actor: Actor): SqlPart {
  const mine = staffClients(actor, 't.client_ref')
  if (!mine.sql || spec.table !== 'tasks') return mine
  return { sql: `${mine.sql} OR t.assigned_to = ?`, params: [...mine.params, actor.name] }
}

/** The select list: every column, with the client name read from the client record. */
function selectList(db: Database, spec: WorkSpec): string {
  const cols = [...columnsOf(db, spec.table)].filter((c) => c !== 'client_name').map((c) => `t."${c}"`)
  const own = columnsOf(db, spec.table).has('client_name') ? 'COALESCE(c.client_name, t.client_name)' : 'c.client_name'
  return `${cols.join(', ')}, ${own} AS client_name`
}

export function listWork(db: Database, actor: Actor, spec: WorkSpec, clientRef?: unknown): Row[] {
  const parts: SqlPart[] = [scope(spec, actor)]
  if (typeof clientRef === 'string' && clientRef !== '') {
    clientForActor(db, clientRef, actor)
    parts.push({ sql: 't.client_ref = ?', params: [clientRef] })
  }
  const w = where(...parts)
  return db.prepare(`SELECT ${selectList(db, spec)} FROM ${spec.table} t LEFT JOIN clients c ON c.ref = t.client_ref${w.sql} ORDER BY ${spec.order}`)
    .all(...w.params) as Row[]
}

/** Throws unless the person may work on this record. */
function checkAccess(db: Database, actor: Actor, spec: WorkSpec, row: Row): void {
  const ref = typeof row.client_ref === 'string' && row.client_ref !== '' ? row.client_ref : null
  if (actor.role !== 'staff') return
  if (spec.table === 'tasks' && row.assigned_to === actor.name) return
  if (ref) {
    clientForActor(db, ref, actor)
    return
  }
  throw new UserFacingError(`Only partners and managers can work on a ${spec.noun} that isn’t for a client.`)
}

function load(db: Database, spec: WorkSpec, id: number): Row {
  const row = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).get(id) as Row | undefined
  if (!row) throw new UserFacingError(`That ${spec.noun} no longer exists.`)
  return row
}

/** Validates what a screen sends and fills in what the app, not the screen, decides. */
function prepare(db: Database, actor: Actor, spec: WorkSpec, input: unknown, before: Row | null): Row {
  const values = pickColumns(db, spec.table, input)
  if (spec.money) checkMoney(spec.table, values, spec.money)
  if ('client_ref' in values) {
    const ref = typeof values.client_ref === 'string' ? values.client_ref.trim() : values.client_ref
    if (ref === '' || ref === null || ref === undefined) values.client_ref = null
    else {
      const client = clientForActor(db, String(ref), actor)
      values.client_ref = client.ref
    }
  }
  const ref = values.client_ref as string | null | undefined
  if (columnsOf(db, spec.table).has('client_name') && ref !== undefined) values.client_name = ref ? clientName(db, ref) : null
  else delete values.client_name
  if (before === null && !ref && actor.role === 'staff') {
    if (spec.table !== 'tasks') throw new UserFacingError(`Choose the client this ${spec.noun} is for.`)
    if (!values.assigned_to) values.assigned_to = actor.name
  }
  spec.check?.({ db, actor, values, before, today: localDate() })
  return values
}

export function createWork(db: Database, actor: Actor, spec: WorkSpec, input: unknown): { id: number } {
  return db.transaction(() => {
    const values = prepare(db, actor, spec, input, null)
    const cols = Object.keys(values)
    if (cols.length === 0) throw new UserFacingError('Nothing to save.')
    let id: number
    try {
      id = Number(db.prepare(`INSERT INTO ${spec.table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => values[c])).lastInsertRowid)
    } catch (err) {
      friendly(err, spec.table)
    }
    const row = load(db, spec, id)
    writeAudit(db, actor, `Created ${spec.noun}`, spec.table, id, null, auditRow(spec.table, row))
    return { id }
  })()
}

export function updateWork(db: Database, actor: Actor, spec: WorkSpec, id: unknown, input: unknown): void {
  const rowId = idArg(id, spec.noun)
  db.transaction(() => {
    const before = load(db, spec, rowId)
    checkAccess(db, actor, spec, before)
    const values = prepare(db, actor, spec, input, before)
    const cols = Object.keys(values).filter((c) => (values[c] ?? null) !== (before[c] ?? null))
    if (cols.length === 0) return
    const stamp = columnsOf(db, spec.table).has('updated_at') ? `, updated_at = datetime('now')` : ''
    try {
      db.prepare(`UPDATE ${spec.table} SET ${cols.map((c) => `"${c}" = ?`).join(', ')}${stamp} WHERE id = ?`).run(...cols.map((c) => values[c]), rowId)
    } catch (err) {
      friendly(err, spec.table)
    }
    const after = load(db, spec, rowId)
    // A member of staff may not move a record somewhere they couldn't then see it.
    if (actor.role === 'staff') checkAccess(db, actor, spec, after)
    const diff = auditChanges(spec.table, before, after)
    if (diff) writeAudit(db, actor, `Updated ${spec.noun}`, spec.table, rowId, diff.before, diff.after)
  })()
}

export function deleteWork(db: Database, actor: Actor, spec: WorkSpec, id: unknown): void {
  const rowId = idArg(id, spec.noun)
  const before = load(db, spec, rowId)
  if (isRetained(spec.table)) requirePartner(actor, `delete ${spec.noun === 'work-in-progress item' ? 'work in progress' : `${spec.noun}s`} — the practice must keep them`)
  checkAccess(db, actor, spec, before)
  db.transaction(() => {
    db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(rowId)
    writeAudit(db, actor, `Deleted ${spec.noun}`, spec.table, rowId, auditRow(spec.table, before), null)
  })()
}

// ── AML checks: one per client ───────────────────────────────────────────────

export function listAml(db: Database, actor: Actor): Row[] {
  const w = where(staffClients(actor, 't.client_ref'))
  const cols = [...columnsOf(db, 'aml_records')].filter((c) => c !== 'client_name').map((c) => `t."${c}"`)
  return db.prepare(`SELECT ${cols.join(', ')}, COALESCE(c.client_name, t.client_name) AS client_name
      FROM aml_records t LEFT JOIN clients c ON c.ref = t.client_ref${w.sql} ORDER BY client_name COLLATE NOCASE ASC`).all(...w.params) as Row[]
}

const RISK_LEVELS = ['low', 'medium', 'high'] as const
const AML_FLAGS: ReadonlyArray<[column: string, label: string]> = [
  ['cdd_completed', 'Whether customer due diligence is complete'],
  ['edd_required', 'Whether enhanced due diligence is needed'],
  ['id_doc_1_verified', 'Whether the first identity document is checked'],
  ['id_doc_2_verified', 'Whether the second identity document is checked'],
  ['poa_verified', 'Whether the proof of address is checked'],
  ['pep_check', 'Whether the politically exposed person check is done'],
  ['sanctions_check', 'Whether the sanctions check is done']
]

/**
 * The rules for an AML check (Money Laundering Regulations 2017): the risk is
 * low, medium or high; a high-risk client needs enhanced due diligence
 * (regulation 33); due diligence marked complete has the date it was done.
 */
function checkAml(c: WorkCheck): void {
  const { values } = c
  if (has(values, 'risk_level')) {
    const v = values.risk_level === null || values.risk_level === '' ? null : String(values.risk_level).trim().toLowerCase()
    if (v !== null && !(RISK_LEVELS as readonly string[]).includes(v)) throw new UserFacingError('Choose a risk level: low, medium or high.')
    values.risk_level = v
  }
  for (const [column, label] of AML_FLAGS) tidyFlag(c, column, label)
  tidyDate(c, 'cdd_date', 'The date due diligence was completed')
  notInFuture(c, 'cdd_date', 'The date due diligence was completed')
  tidyDate(c, 'review_due_date', 'The next review date')
  tidyText(c, 'type', 'The kind of client', 40)
  tidyText(c, 'id_type_1', 'The first identity document', 80)
  tidyText(c, 'id_type_2', 'The second identity document', 80)
  tidyText(c, 'proof_of_address', 'The proof of address', 120)
  tidyText(c, 'source_of_funds', 'The source of funds', 1000)
  tidyText(c, 'notes', 'The notes', 4000)
  if ((changes(c, 'risk_level') || changes(c, 'edd_required')) && willBe(c, 'risk_level') === 'high' && Number(willBe(c, 'edd_required') ?? 0) !== 1) {
    throw new UserFacingError('A high-risk client needs enhanced due diligence (Money Laundering Regulations 2017, regulation 33). Tick it, or choose a lower risk.')
  }
  if (changes(c, 'cdd_completed') && values.cdd_completed === 1 && !willBe(c, 'cdd_date')) {
    throw new UserFacingError('Enter the date customer due diligence was completed.')
  }
}

/** Saves a client's AML check, adding it the first time. */
export function upsertAml(db: Database, actor: Actor, input: unknown): { id: number } {
  const values = pickColumns(db, 'aml_records', input)
  if (typeof values.client_ref !== 'string' || !values.client_ref) throw new UserFacingError('Choose the client this check is for.')
  const client = clientForActor(db, values.client_ref, actor)
  values.client_ref = client.ref
  values.client_name = client.client_name
  return db.transaction(() => {
    const before = (db.prepare('SELECT * FROM aml_records WHERE client_ref = ?').get(client.ref) as Row | undefined) ?? null
    checkAml({ db, actor, values, before, today: localDate() })
    const cols = Object.keys(values)
    try {
      if (before) {
        const set = cols.filter((c) => c !== 'client_ref' && (values[c] ?? null) !== (before[c] ?? null))
        if (set.length) {
          db.prepare(`UPDATE aml_records SET ${set.map((c) => `"${c}" = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
            .run(...set.map((c) => values[c]), before.id)
        }
      } else {
        db.prepare(`INSERT INTO aml_records (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => values[c]))
      }
    } catch (err) {
      friendly(err, 'aml_records')
    }
    const after = db.prepare('SELECT * FROM aml_records WHERE client_ref = ?').get(client.ref) as Row
    if (!before) writeAudit(db, actor, 'Created AML check', 'aml_records', after.id as number, null, auditRow('aml_records', after))
    else {
      const diff = auditChanges('aml_records', before, after)
      if (diff) writeAudit(db, actor, 'Updated AML check', 'aml_records', after.id as number, diff.before, diff.after)
    }
    return { id: after.id as number }
  })()
}

/** Whether the person may delete records of this kind — for screens deciding what to show. */
export const canDeleteWork = (actor: Actor, spec: WorkSpec): boolean => !isRetained(spec.table) || actor.role === 'partner'
