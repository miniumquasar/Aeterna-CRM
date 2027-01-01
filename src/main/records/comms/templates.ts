/**
 * Templates with merge fields, and what fills them. Everyone sees the
 * practice's templates; partners and managers change them. The built-in
 * ones (BUILT_IN_TEMPLATES in the contract) can be reset to their original
 * wording, never deleted. Merging fills a template from the client's record,
 * its main contact, what it owes (the work domain's one receivables rule),
 * its next deadline (the compliance domain's one open-deadline list, which
 * keeps a winding-down client's final returns until they are closed), the
 * firm and the person signed in, plus the few values the caller gives (an
 * HMRC authorisation link and its expiry, or what onboarding waits for);
 * Suggest one looks at the same records and
 * chooses, saying why. Owned by the comms domain.
 */
import { CLIENT_TYPE_LABELS, formatYearEnd, isPerson, nextYearEnd, taxYearOn } from '@shared/domain/clients'
import type {
  EmailTemplate,
  MergeResult,
  MergeValueKey,
  SuggestResult,
  TemplateChannel,
  TemplateSuggestion
} from '@shared/contracts/comms'
import {
  COMMS_LIMITS,
  DEFAULT_TEMPLATE_KEYS,
  MERGE_VALUE_KEYS,
  TEMPLATE_CHANNELS,
  defaultTemplate,
  fillMergeFields,
  placeholdersIn,
  templateKeyFrom,
  templateKeyProblem,
  unfilled
} from '@shared/domain/comms'
import { daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import { formatUtr, formatVatNumber } from '@shared/domain/references'
import { ROLE_LABELS, type Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR, recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import { readFirm } from '../../auth/firm'
import type { Db } from '../../db/connection'
import { UserFacingError, invalid, notFound } from '../../ipc/errors'
import { optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { cddProvided } from '../aml/checks'
import { getClient } from '../clients/clients'
import { listContacts } from '../clients/contacts'
import { isDeadlineClient, openDeadlines } from '../compliance/deadlines'
import { clientReceivables, invoiceOwed } from '../work/receivables'
import { auditChange, clientFor, commsClient, has, insertRow, many, person, updateRow, type Row } from './common'

interface TemplateRow {
  id: number
  key: string
  name: string
  channel: TemplateChannel
  subject: string
  body: string
  built_in: number
  updated_at: string
  updated_by: number | null
  updated_by_name: string | null
}

const SELECT = 'SELECT t.*, u.name AS updated_by_name FROM email_templates t LEFT JOIN users u ON u.id = t.updated_by'

function toTemplate(r: TemplateRow): EmailTemplate {
  const original = r.built_in ? defaultTemplate(r.key) : null
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    channel: r.channel,
    subject: r.subject,
    body: r.body,
    builtIn: r.built_in === 1,
    changed: !!original && (original.name !== r.name || original.subject !== r.subject || original.body !== r.body),
    placeholders: placeholdersIn(`${r.subject}\n${r.body}`),
    updatedAt: r.updated_at,
    updatedBy: person(r.updated_by, r.updated_by_name)
  }
}

export function listTemplates(db: Db): EmailTemplate[] {
  return (db.prepare(`${SELECT} ORDER BY t.name COLLATE NOCASE, t.id`).all() as TemplateRow[]).map(toTemplate)
}

function rowByKey(db: Db, key: string): TemplateRow | null {
  return (db.prepare(`${SELECT} WHERE t.key = ?`).get(key) as TemplateRow | undefined) ?? null
}

function rowById(db: Db, id: number): TemplateRow {
  const row = db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as TemplateRow | undefined
  if (!row) throw notFound('That template no longer exists.')
  return row
}

export function getTemplate(db: Db, req: unknown): EmailTemplate {
  const key = requiredText(record(req).key, 'key', 'The template', { max: COMMS_LIMITS.templateKey })
  const row = rowByKey(db, key)
  if (!row) throw notFound('That template no longer exists.')
  return toTemplate(row)
}

export function saveTemplate(db: Db, actor: Actor, req: unknown, now: Date): EmailTemplate {
  requireRole(actor, 'manager', 'change the practice’s templates')
  const body = record(req)
  const values = record(body.values ?? {})
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The template')
  const text = (field: string, label: string, max: number): string | undefined => (has(values, field) ? requiredText(values[field], field, label, { max }) : undefined)
  const name = text('name', 'The template’s name', COMMS_LIMITS.templateName)
  const subject = has(values, 'subject') ? (optionalText(values.subject, 'subject', 'The subject', { max: COMMS_LIMITS.subject }) ?? '') : undefined
  const bodyText = text('body', 'The message', COMMS_LIMITS.templateBody)
  const channel = optionalOneOf(values.channel, TEMPLATE_CHANNELS, 'channel', 'Where it is used')
  if (subject !== undefined && /[\r\n]/.test(subject)) throw invalid('The subject is one line.', 'subject')
  if (id === null) {
    if (!name) throw invalid('Give the template a name.', 'name')
    if (!bodyText) throw invalid('Write the message the template starts with.', 'body')
    const key = has(values, 'key') && String(values.key).trim() ? String(values.key).trim() : templateKeyFrom(name)
    const problem = templateKeyProblem(key)
    if (problem) throw invalid(problem, 'key')
    if (rowByKey(db, key)) throw new UserFacingError('conflict', `A template with the key ${key} already exists. Choose another name or key.`, 'key')
    const newId = db.transaction(() => {
      const newId = insertRow(db, 'email_templates', { key, name, channel: channel ?? 'both', subject: subject ?? '', body: bodyText, built_in: 0 }, actor, now)
      auditChange(db, actor, { action: 'templates.create', entity: 'email_template', entityId: newId, clientId: null, summary: `Added the template “${name}”`, after: rowById(db, newId) as unknown as Row }, now)
      return newId
    })()
    return toTemplate(rowById(db, newId))
  }
  const before = rowById(db, id)
  const changes: Row = {}
  if (name !== undefined && name !== before.name) changes.name = name
  if (subject !== undefined && subject !== before.subject) changes.subject = subject
  if (bodyText !== undefined && bodyText !== before.body) changes.body = bodyText
  if (channel && channel !== before.channel) changes.channel = channel
  if (Object.keys(changes).length === 0) return toTemplate(before)
  db.transaction(() => {
    updateRow(db, 'email_templates', id, changes, actor, now)
    auditChange(db, actor, { action: 'templates.update', entity: 'email_template', entityId: id, clientId: null, summary: `Changed the template “${before.name}”`, before: before as unknown as Row, after: rowById(db, id) as unknown as Row }, now)
  })()
  return toTemplate(rowById(db, id))
}

export function deleteTemplate(db: Db, actor: Actor, req: unknown, now: Date): void {
  requireRole(actor, 'manager', 'delete the practice’s templates')
  const id = requiredId(record(req).id, 'id', 'The template')
  const before = rowById(db, id)
  if (before.built_in) throw new UserFacingError('conflict', 'Built-in templates can be reset to the original wording, not deleted.')
  db.transaction(() => {
    db.prepare('DELETE FROM email_templates WHERE id = ?').run(id)
    auditChange(db, actor, { action: 'templates.delete', entity: 'email_template', entityId: id, clientId: null, summary: `Deleted the template “${before.name}”`, before: before as unknown as Row }, now)
  })()
}

export function resetTemplate(db: Db, actor: Actor, req: unknown, now: Date): EmailTemplate {
  requireRole(actor, 'manager', 'reset the practice’s templates')
  const key = requiredText(record(req).key, 'key', 'The template', { max: COMMS_LIMITS.templateKey })
  const original = defaultTemplate(key)
  if (!original) throw invalid('That isn’t a built-in template, so there is no original wording to go back to.', 'key')
  const id = db.transaction(() => {
    const before = rowByKey(db, key)
    if (before) {
      updateRow(db, 'email_templates', before.id, { name: original.name, subject: original.subject, body: original.body, channel: original.channel, built_in: 1 }, actor, now)
      auditChange(db, actor, { action: 'templates.reset', entity: 'email_template', entityId: before.id, clientId: null, summary: `Reset the template “${original.name}” to its original wording`, before: before as unknown as Row, after: rowById(db, before.id) as unknown as Row }, now)
      return before.id
    }
    const newId = insertRow(db, 'email_templates', { key, name: original.name, channel: original.channel, subject: original.subject, body: original.body, built_in: 1 }, actor, now)
    auditChange(db, actor, { action: 'templates.reset', entity: 'email_template', entityId: newId, clientId: null, summary: `Restored the built-in template “${original.name}”`, after: rowById(db, newId) as unknown as Row }, now)
    return newId
  })()
  return toTemplate(rowById(db, id))
}

/** Adds any built-in template missing (a template added in a later version); returns how many. */
export function ensureDefaultTemplates(db: Db, now: Date): number {
  let added = 0
  db.transaction(() => {
    for (const key of DEFAULT_TEMPLATE_KEYS) {
      if (rowByKey(db, key)) continue
      const t = defaultTemplate(key)!
      const id = insertRow(db, 'email_templates', { key, name: t.name, channel: t.channel, subject: t.subject, body: t.body, built_in: 1 }, SYSTEM_ACTOR, now)
      recordChange(db, SYSTEM_ACTOR, { action: 'templates.seed', entity: 'email_template', entityId: id, summary: `Added the built-in template “${t.name}”` }, now)
      added += 1
    }
  })()
  return added
}

// ── Merging ─────────────────────────────────────────────────────────────────

const long = (d: CivilDate | null | undefined): string => (d ? formatCivilDate(d, 'long') : '')
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)
/** What somebody is called in a greeting. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name

interface OldestInvoice {
  number: string
  invoiceDate: CivilDate | null
  dueDate: CivilDate | null
  grossPence: number
  owedPence: number
}

/** The open invoices still owed on, oldest due first (what is owed comes from the work domain's one rule). */
function unpaidInvoices(db: Db, actor: Actor, clientId: number, now: Date): OldestInvoice[] {
  const owed = invoiceOwed(db, actor, clientId, now)
  const rows = db.prepare("SELECT id, number, invoice_date, due_date, gross_pence FROM invoices WHERE client_id = ? AND kind = 'invoice' AND status = 'open' ORDER BY due_date, invoice_date, id").all(clientId) as Array<{ id: number; number: string | null; invoice_date: string | null; due_date: string | null; gross_pence: number }>
  return rows.filter((r) => (owed.get(r.id) ?? 0) > 0).map((r) => ({ number: r.number ?? 'Draft', invoiceDate: r.invoice_date, dueDate: r.due_date, grossPence: r.gross_pence, owedPence: owed.get(r.id) ?? 0 }))
}

function invoiceValues(i: OldestInvoice | null): Record<string, string> {
  if (!i) return {}
  return { invoice_number: i.number, invoice_date: long(i.invoiceDate), invoice_due: long(i.dueDate), invoice_owed: formatPence(i.owedPence) }
}

interface DeadlineFacts {
  id: number
  kind: string
  kindLabel: string
  period: string
  dueDate: CivilDate
  daysLeft: number
}

function deadlineValues(d: DeadlineFacts | null): Record<string, string> {
  if (!d) return {}
  return { deadline: `${d.kindLabel} for the ${lowerFirst(d.period)}`, deadline_date: long(d.dueDate), deadline_kind: d.kindLabel, deadline_period: lowerFirst(d.period), deadline_period_title: d.period }
}

export interface MergeContext {
  values: Record<string, string>
  client: { id: number; name: string; type: string; engagementLetterOn: CivilDate | null; noLonger: string | null } | null
  invoices: OldestInvoice[]
  deadlines: DeadlineFacts[]
}

/** Everything a template can be filled with, for a client (or just the firm and the person when there is none). */
export function mergeContext(db: Db, actor: Actor, clientId: number | null, now: Date): MergeContext {
  const today = todayInLondon(now)
  const firm = readFirm(db)
  const values: Record<string, string> = {
    firm_name: firm?.name ?? '',
    firm_phone: firm?.phone ?? '',
    firm_email: firm?.email ?? '',
    firm_address: [firm?.addressLine1, firm?.addressLine2, firm?.town, firm?.county, firm?.postcode].map((v) => (v ?? '').trim()).filter(Boolean).join(', '),
    your_name: actor.name,
    your_role: ROLE_LABELS[actor.role],
    today: long(today),
    tax_year: taxYearOn(today)
  }
  if (clientId === null) return { values, client: null, invoices: [], deadlines: [] }
  const c = getClient(db, actor, clientId)
  const contacts = listContacts(db, actor, clientId)
  const contact = contacts.find((k) => k.isPrimary) ?? contacts[0] ?? null
  const greetingName = contact ? firstName(contact.name) : isPerson(c.type) ? firstName(c.name) : null
  Object.assign(values, {
    client_name: c.name,
    client_code: c.code,
    trading_name: c.tradingName ?? '',
    client_type: CLIENT_TYPE_LABELS[c.type],
    company_number: c.companyNumber ?? '',
    utr: c.utr ? formatUtr(c.utr) : c.ctUtr ? formatUtr(c.ctUtr) : '',
    vat_number: c.vatNumber ? formatVatNumber(c.vatNumber) : '',
    paye_ref: c.payeRef ?? '',
    year_end: c.yearEnd ? formatYearEnd(c.yearEnd, true) : '',
    next_year_end: c.yearEnd ? long(nextYearEnd(c.yearEnd, today)) : '',
    client_email: c.email ?? '',
    client_phone: c.phone ?? '',
    client_address: [c.address.line1, c.address.line2, c.address.town, c.address.county, c.address.postcode].map((v) => (v ?? '').trim()).filter(Boolean).join(', '),
    looked_after_by: c.assignedTo?.name ?? '',
    partner_name: c.partner?.name ?? '',
    greeting: greetingName ? `Dear ${greetingName}` : 'Dear Sir or Madam',
    contact_name: contact?.name ?? (isPerson(c.type) ? c.name : ''),
    contact_first_name: greetingName ?? '',
    contact_email: contact?.email ?? c.email ?? ''
  })
  const money = clientReceivables(db, actor, clientId, now)
  values.amount_owed = money.owedPence > 0 ? formatPence(money.owedPence) : ''
  values.amount_overdue = money.overduePence > 0 ? formatPence(money.overduePence) : ''
  const invoices = unpaidInvoices(db, actor, clientId, now)
  Object.assign(values, invoiceValues(invoices[0] ?? null))
  // A winding-down client (Ceased or Dissolved, but not a former client) keeps its open rows here,
  // as on every deadline list, until they are closed (07 §36.5); a former client has none.
  const deadlines = !isDeadlineClient(c) ? [] : openDeadlines(db, actor, { includeOverdue: true, clientId, now }).map((d): DeadlineFacts => ({ id: d.id, kind: d.kind, kindLabel: d.kindLabel, period: d.period, dueDate: d.dueDate, daysLeft: d.daysLeft }))
  Object.assign(values, deadlineValues(deadlines[0] ?? null))
  values.overdue_deadlines = String(deadlines.filter((d) => d.daysLeft < 0).length)
  return { values, client: { id: c.id, name: c.name, type: c.type, engagementLetterOn: c.engagementLetterOn, noLonger: c.noLonger }, invoices, deadlines }
}

function merged(subject: string, body: string, values: Record<string, string>): MergeResult {
  const s = fillMergeFields(subject, values)
  const b = fillMergeFields(body, values)
  return { subject: s, body: b, unfilled: unfilled(`${s}\n${b}`), values }
}

const MERGE_VALUE_LIMIT = 2000

/** The caller's values (MERGE_VALUE_KEYS only), checked and written as they are filled. */
function callerValues(req: unknown): Partial<Record<MergeValueKey, string>> {
  if (req === undefined || req === null) return {}
  const given = record(req)
  const allowed = MERGE_VALUE_KEYS as readonly string[]
  const other = Object.keys(given).find((k) => !allowed.includes(k))
  if (other !== undefined) throw invalid(`Only an HMRC authorisation link, when it expires, and what onboarding waits for can be given with a template, not {${other}}.`, 'values')
  const out: Partial<Record<MergeValueKey, string>> = {}
  const link = optionalText(given.hmrc_authorisation_link, 'values', 'The authorisation link', { max: MERGE_VALUE_LIMIT })
  if (link) {
    if (!/^https:\/\/\S+$/.test(link)) throw invalid('The authorisation link is the https:// address HMRC gave.', 'values')
    out.hmrc_authorisation_link = link
  }
  const expires = optionalDate(given.hmrc_authorisation_expires_on, 'values', 'When the link expires')
  if (expires) out.hmrc_authorisation_expires_on = long(expires)
  const items = optionalText(given.onboarding_items, 'values', 'What onboarding waits for', { max: MERGE_VALUE_LIMIT })
  if (items) out.onboarding_items = items
  return out
}

export function mergeTemplate(db: Db, actor: Actor, req: unknown, now: Date): MergeResult {
  const body = record(req ?? {})
  const given = callerValues(body.values)
  const clientId = optionalInteger(body.clientId, 'clientId', 'The client', { min: 1 })
  const key = optionalText(body.templateKey, 'templateKey', 'The template', { max: COMMS_LIMITS.templateKey })
  let subject = optionalText(body.subject, 'subject', 'The subject', { max: COMMS_LIMITS.subject }) ?? ''
  let text = typeof body.body === 'string' ? body.body.slice(0, COMMS_LIMITS.body) : ''
  if (key) {
    const t = rowByKey(db, key)
    if (!t) throw notFound('That template no longer exists.')
    subject = t.subject
    text = t.body
  }
  const ctx = mergeContext(db, actor, clientId, now)
  return merged(subject, text, { ...ctx.values, ...given })
}

// ── Suggest one ─────────────────────────────────────────────────────────────

/** The template for a kind of deadline ('vat_q3' → the VAT reminder); the general reminder otherwise. */
export function templateForDeadline(kind: string): string {
  const k = kind.toLowerCase()
  if (k.startsWith('vat')) return 'vat_return_reminder'
  if (k.includes('self_assessment') || k === 'sa' || k.startsWith('sa_')) return 'self_assessment_reminder'
  if (k.includes('confirmation')) return 'confirmation_statement_reminder'
  if (k.startsWith('ct') || k.includes('corporation')) return 'corporation_tax_reminder'
  if (k.includes('accounts')) return 'records_request'
  return 'deadline_reminder'
}

/** Templates chosen from the client's own records, best first, each saying why and filled from what led to it. */
export function suggestTemplates(db: Db, actor: Actor, clientId: number, now: Date): SuggestResult {
  const client = clientFor(db, actor, clientId)
  const ctx = mergeContext(db, actor, clientId, now)
  const today = todayInLondon(now)
  const out: TemplateSuggestion[] = []
  const used = new Set<string>()
  const add = (key: string, reason: string, urgency: TemplateSuggestion['urgency'], extra: Record<string, string> = {}): void => {
    const t = rowByKey(db, key) ?? rowByKey(db, 'deadline_reminder')
    if (!t || used.has(t.key)) return
    used.add(t.key)
    const m = merged(t.subject, t.body, { ...ctx.values, ...extra })
    out.push({ templateKey: t.key, templateName: t.name, reason, urgency, subject: m.subject, body: m.body, unfilled: m.unfilled })
  }
  const name = client.client_name
  for (const d of ctx.deadlines.filter((d) => d.daysLeft < 0)) {
    add(templateForDeadline(d.kind), `The ${lowerFirst(d.kindLabel)} for the ${lowerFirst(d.period)} fell due on ${formatCivilDate(d.dueDate)}: ${many(-d.daysLeft, 'day', 'days')} overdue.`, 'overdue', deadlineValues(d))
  }
  for (const i of ctx.invoices.filter((i) => i.dueDate && daysBetween(i.dueDate, today) > 0)) {
    add('fee_payment_reminder', `Invoice ${i.number} for ${formatPence(i.grossPence)} fell due on ${formatCivilDate(i.dueDate)}: ${formatPence(i.owedPence)} is still owed, ${many(daysBetween(i.dueDate!, today), 'day', 'days')} late.`, 'overdue', invoiceValues(i))
  }
  for (const d of ctx.deadlines.filter((d) => d.daysLeft >= 0 && d.daysLeft <= 30)) {
    add(templateForDeadline(d.kind), `The ${lowerFirst(d.kindLabel)} for the ${lowerFirst(d.period)} is due on ${formatCivilDate(d.dueDate)}${d.daysLeft === 0 ? ' (today)' : ` (in ${many(d.daysLeft, 'day', 'days')})`}.`, 'due', deadlineValues(d))
  }
  for (const i of ctx.invoices.filter((i) => i.dueDate && daysBetween(i.dueDate, today) <= 0 && daysBetween(today, i.dueDate) <= 14)) {
    add('fee_payment_reminder', `Invoice ${i.number} for ${formatPence(i.grossPence)} falls due on ${formatCivilDate(i.dueDate)}: ${formatPence(i.owedPence)} is still owed.`, 'due', invoiceValues(i))
  }
  if (!ctx.client?.noLonger) {
    if (!cddProvided(db, [clientId]).has(clientId)) add('aml_documents_request', `No verified AML check is on file for ${name}, so identity documents are still needed.`, 'missing')
    if (!ctx.client?.engagementLetterOn) add('engagement_letter', `No engagement letter date is recorded for ${name}.`, 'missing')
  }
  add('general_update', out.length ? 'Or just keep in touch: nothing else is outstanding beyond the above.' : `Nothing is outstanding for ${name}: a general check-in keeps the relationship warm.`, 'routine')
  return { client: commsClient(client), suggestions: out }
}
