/**
 * Work in progress: time (minutes at an hourly rate) and fixed fees
 * recorded per client, valued in whole pence, billable or not, and billed
 * onto a draft invoice (invoices.ts). A record the practice must keep: it
 * stops a client being deleted, and only a partner deletes an entry. An
 * entry already on an invoice can't be changed: cancel or delete the draft
 * first. Staff see and change only their own clients' work. Owned by the
 * work domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import { SERVICE_KINDS, serviceLabel } from '@shared/domain/clients'
import type { SaveWipInput, WipClientTotal, WipEntry, WipInput, WipKind, WipList, WipListQuery, WipTotals } from '@shared/contracts/work'
import { BILLING_LIMITS, WIP_KINDS, WIP_VIEWS } from '@shared/domain/work'
import { todayInLondon } from '@shared/domain/dates'
import { formatPence, timeValue } from '@shared/domain/money'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, clientScopeSql, requirePartnerToDelete } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { WipEntriesRow } from '../../db/schema.generated'
import { wordsMatchSql } from '../../db/sql'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalBoolean, optionalInteger, optionalPence, optionalText, record, requiredDate, requiredId, requiredText } from '../../ipc/input'
import { CLIENT_COLUMNS, activePerson, changedWords, dateRange, has, idList, insertRow, limitOf, onlyChanged, optionalWholeNumber, person, searchOf, updateRow, workClient, type ClientColumns, type Row } from './common'

/** An entry as SELECT_WIP reads it: its own columns, its client's and the joined person and invoice. */
export type WipDbRow = Pick<
  WipEntriesRow,
  'id' | 'client_id' | 'entry_date' | 'description' | 'service' | 'minutes' | 'rate_pence' | 'value_pence' | 'billable' | 'person_id' | 'invoice_id' | 'created_at' | 'updated_at'
> &
  ClientColumns & {
    kind: WipKind
    person_name: string | null
    invoice_number: string | null
    invoice_status: 'draft' | 'open' | 'paid' | 'cancelled' | null
  }

/** An entry with its client, the person who did it and the invoice it is on: `w`, `c`, `p` and `i`. */
const FROM_WIP = `
  FROM wip_entries w
  JOIN clients c ON c.id = w.client_id
  LEFT JOIN users p ON p.id = w.person_id
  LEFT JOIN invoices i ON i.id = w.invoice_id`

export const SELECT_WIP = `
  SELECT w.*, ${CLIENT_COLUMNS}, p.name AS person_name, i.number AS invoice_number, i.status AS invoice_status${FROM_WIP}`

export function toWipEntry(r: WipDbRow, actor: Actor): WipEntry {
  return {
    id: r.id,
    client: workClient(r),
    entryDate: r.entry_date,
    kind: r.kind,
    description: r.description,
    service: r.service,
    serviceLabel: r.service ? serviceLabel(r.service) : null,
    minutes: r.minutes,
    ratePence: r.rate_pence,
    valuePence: r.value_pence,
    billable: r.billable === 1,
    person: person(r.person_id, r.person_name),
    invoice: r.invoice_id !== null ? { id: r.invoice_id, number: r.invoice_number, status: r.invoice_status ?? 'draft' } : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    can: { change: r.invoice_id === null, delete: roleAtLeast(actor.role, 'partner') }
  }
}

function wipDbRow(db: Db, id: number): WipDbRow | null {
  return (db.prepare(`${SELECT_WIP} WHERE w.id = ?`).get(id) as WipDbRow | undefined) ?? null
}

function wipFor(db: Db, actor: Actor, id: number): WipDbRow {
  const row = wipDbRow(db, id)
  if (!row) throw notFound('That work in progress entry is no longer on file.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

export function getWip(db: Db, actor: Actor, id: number): WipEntry {
  return toWipEntry(wipFor(db, actor, id), actor)
}

const UNBILLED_SQL = 'w.invoice_id IS NULL AND w.billable = 1'

/** A string literal in SQL, for text written in the code (the service labels), never for what a person typed. */
const sqlText = (text: string): string => `'${text.replace(/'/g, "''")}'`

/** The characters serviceLabel() finds no words in: '_' and '-', and the white space String.prototype.trim() removes. */
const NO_WORDS = `char(${[0x5f, 0x2d, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff].join(', ')})`

/**
 * The entry's service label in SQL, as toWipEntry() gives it, so the search
 * reads the words the screen shows: NULL for no service, the label of a key
 * in SERVICE_KINDS, 'Service' for a key with no words, and otherwise the key
 * itself. That last is a key from outside the list, which only an older
 * import or a direct call stores; serviceLabel() only spaces out its '_' and
 * '-' and capitalises its first letter, so its search form is the key's (a
 * first letter whose capital is not one letter, like 'ß', is the exception).
 */
const SERVICE_LABEL_SQL = `CASE WHEN w.service IS NULL OR w.service = '' THEN NULL
  ${SERVICE_KINDS.map((s) => `WHEN w.service = ${sqlText(s.key)} THEN ${sqlText(s.label)}`).join('\n  ')}
  WHEN trim(w.service, ${NO_WORDS}) = '' THEN 'Service'
  ELSE w.service END`

/** What the search reads, in the order the old JavaScript filter joined it: the description, the client's name and code, the service, who did it and the invoice number. */
const SEARCHED = ['w.description', 'c.name', 'c.code', SERVICE_LABEL_SQL, 'p.name', 'i.number']

/** The Work in progress screen: entries by view, with the totals and the clients with unbilled work. */
export function listWip(db: Db, actor: Actor, req: WipListQuery | undefined, now: Date): WipList {
  const body = req ? record(req) : {}
  const show = body.show === undefined || body.show === null ? 'unbilled' : oneOf(body.show, WIP_VIEWS, 'show', 'Which entries')
  const clientId = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
  if (clientId !== null) assertClientAccess(db, actor, clientId)
  const personId = body.personId === undefined || body.personId === null ? null : requiredId(body.personId, 'personId', 'The person')
  const { from, to } = dateRange(body)
  const query = searchOf(body)
  const limit = limitOf(body)
  const offset = optionalInteger(body.offset, 'offset', 'Where the page starts', { min: 0 }) ?? 0
  const scope = clientScopeSql(actor, 'c')

  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (show === 'unbilled') parts.push(UNBILLED_SQL)
  else if (show === 'billed') parts.push('w.invoice_id IS NOT NULL')
  else if (show === 'not_billable') parts.push('w.billable = 0 AND w.invoice_id IS NULL')
  if (clientId !== null) {
    parts.push('w.client_id = ?')
    params.push(clientId)
  }
  if (personId !== null) {
    parts.push('w.person_id = ?')
    params.push(personId)
  }
  if (from) {
    parts.push('w.entry_date >= ?')
    params.push(from)
  }
  if (to) {
    parts.push('w.entry_date <= ?')
    params.push(to)
  }
  const search = wordsMatchSql(SEARCHED, query)
  parts.push(search.sql)
  params.push(...search.params)
  const where = parts.join(' AND ')
  const total = (db.prepare(`SELECT count(*) AS n ${FROM_WIP} WHERE ${where}`).get(...params) as { n: number }).n
  const rows = (db.prepare(`${SELECT_WIP} WHERE ${where} ORDER BY w.entry_date DESC, w.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as WipDbRow[]).map((r) => toWipEntry(r, actor))

  const t = db
    .prepare(
      `SELECT coalesce(sum(CASE WHEN ${UNBILLED_SQL} THEN w.value_pence END), 0) AS unbilled,
         coalesce(sum(CASE WHEN ${UNBILLED_SQL} THEN w.minutes END), 0) AS minutes,
         coalesce(sum(CASE WHEN ${UNBILLED_SQL} THEN 1 END), 0) AS entries,
         coalesce(sum(CASE WHEN w.billable = 0 AND w.invoice_id IS NULL THEN w.value_pence END), 0) AS not_billable,
         coalesce(sum(CASE WHEN w.invoice_id IS NOT NULL THEN w.value_pence END), 0) AS billed
       FROM wip_entries w JOIN clients c ON c.id = w.client_id WHERE ${scope.sql}`
    )
    .get(...scope.params) as { unbilled: number; minutes: number; entries: number; not_billable: number; billed: number }
  const totals: WipTotals = { unbilledPence: t.unbilled, unbilledMinutes: t.minutes, unbilledEntries: t.entries, notBillablePence: t.not_billable, billedPence: t.billed }

  const byClient = (
    db
      .prepare(
        `SELECT ${CLIENT_COLUMNS}, sum(w.value_pence) AS pence, coalesce(sum(w.minutes), 0) AS minutes, count(*) AS entries, min(w.entry_date) AS oldest
         FROM wip_entries w JOIN clients c ON c.id = w.client_id WHERE ${scope.sql} AND ${UNBILLED_SQL}
         GROUP BY w.client_id ORDER BY pence DESC, c.name COLLATE NOCASE`
      )
      .all(...scope.params) as Array<ClientColumns & { pence: number; minutes: number; entries: number; oldest: string }>
  ).map((r): WipClientTotal => ({ client: workClient(r), unbilledPence: r.pence, unbilledMinutes: r.minutes, entries: r.entries, oldest: r.oldest }))

  const people = db
    .prepare(`SELECT DISTINCT p.id, p.name FROM wip_entries w JOIN clients c ON c.id = w.client_id JOIN users p ON p.id = w.person_id WHERE ${scope.sql} ORDER BY p.name COLLATE NOCASE`)
    .all(...scope.params) as PersonRef[]

  return { rows, total, totals, byClient, people, today: todayInLondon(now), canDelete: roleAtLeast(actor.role, 'partner') }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const FIELD_WORDS: Record<string, string> = {
  client_id: 'client',
  entry_date: 'date',
  kind: 'kind',
  description: 'description',
  service: 'service',
  minutes: 'time',
  rate_pence: 'rate',
  value_pence: 'value',
  billable: 'whether it is billable',
  person_id: 'who did it'
}

export const auditableWip = (r: WipDbRow | null): Row | null =>
  r && {
    client_id: r.client_id,
    entry_date: r.entry_date,
    kind: r.kind,
    description: r.description,
    service: r.service,
    minutes: r.minutes,
    rate_pence: r.rate_pence,
    value_pence: r.value_pence,
    billable: r.billable,
    person_id: r.person_id,
    invoice_id: r.invoice_id
  }

function refuseIfBilled(r: WipDbRow, what: string): void {
  if (r.invoice_id === null) return
  const inv = r.invoice_number ?? 'a draft invoice'
  throw conflict(`This entry is already on ${inv}, so it can’t be ${what}. ${r.invoice_status === 'draft' ? 'Take it off the draft, or delete the draft, first.' : 'Raise a credit note if the invoice is wrong.'}`)
}

/** Records time or a fixed fee, or changes an unbilled entry. */
export function saveWip(db: Db, actor: Actor, req: SaveWipInput | undefined, now: Date): WipEntry {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The entry')
  const v = record(body.values) as Partial<WipInput> & Record<string, unknown>
  const today = todayInLondon(now)
  return db.transaction((): WipEntry => {
    const before = id === null ? null : wipFor(db, actor, id)
    if (before) refuseIfBilled(before, 'changed')
    const values: Row = {}
    const clientId = before && !has(v, 'clientId') ? before.client_id : requiredId(v.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    values.client_id = clientId
    if (!before || has(v, 'entryDate')) {
      const d = requiredDate(v.entryDate, 'entryDate', 'The date')
      if (d > today) throw invalid('The date can’t be in the future.', 'entryDate')
      values.entry_date = d
    }
    const kind: WipKind = !before || has(v, 'kind') ? oneOf(v.kind, WIP_KINDS, 'kind', 'The kind of entry') : before.kind
    values.kind = kind
    if (!before || has(v, 'description')) values.description = requiredText(v.description, 'description', 'What the work was', { max: BILLING_LIMITS.description })
    if (!before || has(v, 'service')) values.service = optionalText(v.service, 'service', 'The service', { max: 60 })
    if (kind === 'time') {
      const minutes = !before || has(v, 'minutes') ? optionalWholeNumber(v.minutes, 'minutes', 'The time', 100_000) : before.minutes
      const rate = !before || has(v, 'ratePence') ? optionalPence(v.ratePence, 'ratePence', 'The hourly rate') : before.rate_pence
      if (minutes === null || minutes === 0) throw invalid('Enter the time spent, like 1:30 or 45m.', 'minutes')
      if (rate === null) throw invalid('Enter the hourly rate.', 'ratePence')
      values.minutes = minutes
      values.rate_pence = rate
      values.value_pence = timeValue(minutes, rate)
    } else {
      const value = !before || has(v, 'valuePence') ? optionalPence(v.valuePence, 'valuePence', 'The fee') : before.value_pence
      if (value === null) throw invalid('Enter the fee.', 'valuePence')
      values.minutes = has(v, 'minutes') ? optionalWholeNumber(v.minutes, 'minutes', 'The time', 100_000) : before && before.kind === 'fee' ? before.minutes : null
      values.rate_pence = null
      values.value_pence = value
    }
    if (!before || has(v, 'billable')) values.billable = (optionalBoolean(v.billable, 'billable', 'Whether it is billable') ?? true) ? 1 : 0
    if (!before || has(v, 'personId')) {
      const who = has(v, 'personId') ? (v.personId as number | null) : actor.id
      values.person_id = who === null ? null : activePerson(db, who, 'personId').id
    }

    if (before) {
      const changes = onlyChanged(before as unknown as Row, values)
      if (Object.keys(changes).length === 0) return toWipEntry(before, actor)
      updateRow(db, 'wip_entries', before.id, changes, actor, now)
      const after = wipDbRow(db, before.id) as WipDbRow
      recordChange(
        db,
        actor,
        {
          action: 'wip.update',
          entity: 'wip_entry',
          entityId: before.id,
          clientId: after.client_id,
          summary: `Changed the work in progress entry for ${after.client_name} (${changedWords(changes, FIELD_WORDS)})`,
          before: auditableWip(before),
          after: auditableWip(after)
        },
        now
      )
      return toWipEntry(after, actor)
    }
    const rowId = insertRow(db, 'wip_entries', values, actor, now)
    const after = wipDbRow(db, rowId) as WipDbRow
    recordChange(
      db,
      actor,
      {
        action: 'wip.create',
        entity: 'wip_entry',
        entityId: rowId,
        clientId: after.client_id,
        summary: `Recorded ${after.kind === 'time' ? 'time' : 'a fee'} of ${formatPence(after.value_pence)} for ${after.client_name}: ${after.description}`,
        after: auditableWip(after)
      },
      now
    )
    return toWipEntry(after, actor)
  })()
}

/** Marks unbilled entries billable or not (written off, or covered by a fixed fee). */
export function setWipBillable(db: Db, actor: Actor, req: { ids: number[]; billable: boolean } | undefined, now: Date): { changed: number } {
  const body = record(req)
  const ids = idList(body.ids, 'entries')
  const billable = optionalBoolean(body.billable, 'billable', 'Whether it is billable')
  if (billable === null) throw invalid('Say whether the entries are billable.', 'billable')
  return db.transaction(() => {
    let changed = 0
    for (const id of ids) {
      const before = wipFor(db, actor, id)
      refuseIfBilled(before, billable ? 'marked billable' : 'written off')
      if ((before.billable === 1) === billable) continue
      updateRow(db, 'wip_entries', id, { billable: billable ? 1 : 0 }, actor, now)
      recordChange(
        db,
        actor,
        {
          action: 'wip.setBillable',
          entity: 'wip_entry',
          entityId: id,
          clientId: before.client_id,
          summary: `${billable ? 'Marked billable' : 'Marked not billable'}: ${formatPence(before.value_pence)} for ${before.client_name} (${before.description})`,
          before: { billable: before.billable },
          after: { billable: billable ? 1 : 0 }
        },
        now
      )
      changed += 1
    }
    return { changed }
  })()
}

/** Partners only: work in progress is a record the practice must keep. */
export function deleteWip(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  requirePartnerToDelete(actor, 'work in progress')
  const id = requiredId(record(req).id, 'id', 'The entry')
  db.transaction(() => {
    const before = wipFor(db, actor, id)
    refuseIfBilled(before, 'deleted')
    db.prepare('DELETE FROM wip_entries WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'wip.delete', entity: 'wip_entry', entityId: id, clientId: before.client_id, summary: `Deleted the work in progress entry of ${formatPence(before.value_pence)} for ${before.client_name} (${before.description})`, before: auditableWip(before) },
      now
    )
  })()
}

/** A client's unbilled entries, oldest first (for the client file and billing). */
export function unbilledFor(db: Db, clientId: number, actor: Actor): WipEntry[] {
  return (db.prepare(`${SELECT_WIP} WHERE w.client_id = ? AND ${UNBILLED_SQL} ORDER BY w.entry_date, w.id`).all(clientId) as WipDbRow[]).map((r) => toWipEntry(r, actor))
}
