/**
 * Adding a short list of clients pasted from a spreadsheet (the master
 * workbook goes through Import instead). Managers and partners.
 *
 * The preview writes nothing: it says, row by row, what will be added, the
 * type it will have and how that was found, and why a row will be left out
 * (no name, a code or company number already used, the same client twice).
 * References are checked the same way as everywhere: one that fails is
 * added as entered and flagged under Issues. An email or phone number that
 * can't be right is left out with a note rather than stopping the row.
 * A VAT periods column is read with the one stagger reader the workbook
 * import uses (C6.1a); a text it can't read, or one that could mean more
 * than one stagger, sets none and says so.
 * Adding runs the same preview again and adds exactly the rows it marks
 * ready, all in one go.
 */
import {
  CLIENT_TYPE_LABELS,
  CLIENT_TYPES,
  MAX_IMPORT_ROWS,
  codeProblem,
  emailProblem,
  parseClientType,
  phoneProblem,
  typeFromName,
  type ClientType,
  type ImportInput,
  type ImportPreview,
  type ImportPreviewRow,
  type ImportResult
} from '@shared/contracts/clients'
import { VAT_STAGGER_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUS_LABELS, parseClientStatus, type ClientStatus } from '@shared/domain/client-status'
import { checkCompanyNumber, checkUtr, checkVatNumber, keptAsEntered, type ReferenceResult } from '@shared/domain/references'
import { parseVatStagger } from '@shared/domain/vat-stagger'
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid } from '../../ipc/errors'
import { oneOf } from '../../ipc/input'
import { addClientFromList } from './clients'
import { activePerson, record, requiredId } from './common'
import { nameKey } from './search'

interface Planned {
  preview: ImportPreviewRow
  /** What addClientFromList is given, as the edit dialog would send it. */
  values: Record<string, unknown>
}

const cell = (row: Record<string, unknown>, key: string): string => {
  const v = row[key]
  return typeof v === 'string' || typeof v === 'number' ? keptAsEntered(String(v)) : ''
}

const REFERENCES: Array<{ key: 'companyNumber' | 'utr' | 'vatNumber'; label: string; check: (raw: string) => ReferenceResult }> = [
  { key: 'companyNumber', label: 'The company number', check: checkCompanyNumber },
  { key: 'utr', label: 'The UTR', check: checkUtr },
  { key: 'vatNumber', label: 'The VAT number', check: checkVatNumber }
]

function plan(db: Db, req: ImportInput | undefined): { planned: Planned[]; assignedToId: number | null } {
  const body = record(req)
  if (!Array.isArray(body.rows) || body.rows.length === 0) throw invalid('Paste at least one client, with a name in each row.', 'rows')
  if (body.rows.length > MAX_IMPORT_ROWS) {
    throw invalid(`That’s ${body.rows.length.toLocaleString('en-GB')} rows. Paste at most ${MAX_IMPORT_ROWS} at a time, or bring the workbook in through Import.`, 'rows')
  }
  const defaultType = body.defaultType === undefined || body.defaultType === null ? 'company' : (oneOf(body.defaultType, CLIENT_TYPES, 'defaultType', 'The type for rows with none') as ClientType)
  const assignedToId = body.assignedToId === undefined || body.assignedToId === null ? null : requiredId(body.assignedToId, 'assignedToId', 'The person')
  if (assignedToId !== null) activePerson(db, assignedToId, 'assignedToId')

  // What the practice already has, so a client isn't added twice.
  const existing = db.prepare('SELECT id, name, code, company_number FROM clients').all() as Array<{ id: number; name: string; code: string; company_number: string | null }>
  const byName = new Map(existing.map((c) => [nameKey(c.name), c]))
  for (const o of db.prepare('SELECT c.name, c.code, o.name_key FROM client_other_names o JOIN clients c ON c.id = o.client_id').all() as Array<{ name: string; code: string; name_key: string }>) {
    if (!byName.has(o.name_key)) byName.set(o.name_key, { id: 0, name: o.name, code: o.code, company_number: null })
  }
  const byCode = new Map(existing.map((c) => [c.code.toUpperCase(), c]))
  const byNumber = new Map(existing.filter((c) => c.company_number).map((c) => [c.company_number as string, c]))
  const seenNames = new Map<string, number>()
  const seenCodes = new Map<string, number>()
  const seenNumbers = new Map<string, number>()

  const planned = (body.rows as unknown[]).map((raw, index): Planned => {
    const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const name = cell(row, 'name').slice(0, 200)
    const notes: string[] = []
    let skipReason: string | null = null
    const skip = (why: string): void => {
      skipReason ??= why
    }

    const typed = cell(row, 'type')
    let type: ClientType
    let typeFrom: ImportPreviewRow['typeFrom']
    const fromColumn = parseClientType(typed)
    const fromName = typeFromName(name)
    if (fromColumn) {
      type = fromColumn
      typeFrom = 'column'
    } else if (fromName) {
      type = fromName
      typeFrom = 'name'
      if (typed) notes.push(`“${typed}” isn’t a type this app knows, so the name decided it: ${CLIENT_TYPE_LABELS[type]}.`)
    } else {
      type = defaultType
      typeFrom = 'default'
      if (typed) notes.push(`“${typed}” isn’t a type this app knows, so it will be added as ${CLIENT_TYPE_LABELS[type].toLowerCase()}.`)
    }

    const statusText = cell(row, 'status')
    let status: ClientStatus = 'active'
    if (statusText) {
      const s = parseClientStatus(statusText)
      if (s) status = s
      else notes.push(`“${statusText}” isn’t a status this app knows, so it will be added as ${CLIENT_STATUS_LABELS.active}.`)
    }

    if (!name) skip('There’s no name in this row.')
    const key = nameKey(name)
    if (name && key) {
      const already = byName.get(key)
      if (already) skip(`Already a client: ${already.name} (${already.code}).`)
      const twin = seenNames.get(key)
      if (twin !== undefined) skip(`The same name as row ${twin + 1}.`)
      else seenNames.set(key, index)
    }

    const values: Record<string, unknown> = { name, type, status }
    const code = cell(row, 'code').toUpperCase()
    if (code) {
      const problem = codeProblem(code)
      const used = byCode.get(code)
      if (problem) skip(problem)
      else if (used) skip(`The code ${code} is already used by ${used.name}.`)
      else if (seenCodes.has(code)) skip(`The code ${code} is also in row ${(seenCodes.get(code) ?? 0) + 1}.`)
      else {
        seenCodes.set(code, index)
        values.code = code
      }
    }

    for (const ref of REFERENCES) {
      const text = cell(row, ref.key)
      if (!text) continue
      if (text.length > 40) {
        notes.push(`${ref.label} is too long to be one, so it was left out.`)
        continue
      }
      const result = ref.check(text)
      values[ref.key] = text
      if (result.verdict === 'invalid') notes.push(`${ref.label} doesn’t pass its check, so it will be added as entered and flagged under Issues.`)
      else if (result.verdict === 'unusual' && result.note) notes.push(`${ref.label}: ${result.note}`)
      if (ref.key === 'companyNumber') {
        const tidy = result.value
        const used = byNumber.get(tidy)
        if (used) skip(`A client with this company number already exists: ${used.name} (${used.code}).`)
        else if (seenNumbers.has(tidy)) skip(`The same company number as row ${(seenNumbers.get(tidy) ?? 0) + 1}.`)
        else seenNumbers.set(tidy, index)
      }
    }

    const periods = cell(row, 'vatStagger')
    if (periods) {
      const reading = parseVatStagger(periods)
      if (reading?.kind === 'stagger') values.vatStagger = reading.stagger
      else if (reading?.kind === 'ambiguous') {
        const could = reading.candidates.map((s) => VAT_STAGGER_LABELS[s].toLowerCase()).join(', or ')
        notes.push(`“${periods.slice(0, 60)}” could mean ${could}, so the VAT periods were left for you to choose.`)
      } else notes.push(`“${periods.slice(0, 60)}” doesn’t say which VAT periods, so they were left for you to choose.`)
    }

    const trading = cell(row, 'tradingName')
    if (trading) values.tradingName = trading.slice(0, 200)
    const email = cell(row, 'email')
    if (email) {
      if (emailProblem(email)) notes.push(`“${email}” doesn’t look like an email address, so it was left out.`)
      else values.email = email
    }
    const phone = cell(row, 'phone')
    if (phone) {
      if (phoneProblem(phone) || phone.length > 40) notes.push(`“${phone}” doesn’t look like a phone number, so it was left out.`)
      else values.phone = phone
    }
    const postcode = cell(row, 'postcode')
    if (postcode) values.address = { postcode: postcode.slice(0, 12) }
    const note = cell(row, 'notes')
    if (note) values.notes = note.slice(0, 5000)
    if (assignedToId !== null) values.assignedToId = assignedToId

    return { preview: { index, name: name || '(no name)', type, typeFrom, status, ready: skipReason === null, skipReason, notes }, values }
  })
  return { planned, assignedToId }
}

export function previewImport(db: Db, actor: Actor, req: ImportInput | undefined): ImportPreview {
  requireRole(actor, 'manager', 'add a list of clients')
  const { planned } = plan(db, req)
  const rows = planned.map((p) => p.preview)
  const ready = rows.filter((r) => r.ready).length
  return { rows, ready, skipped: rows.length - ready }
}

export function importRows(db: Db, actor: Actor, req: ImportInput | undefined, now: Date): ImportResult {
  requireRole(actor, 'manager', 'add a list of clients')
  return db.transaction(() => {
    const { planned } = plan(db, req)
    const result: ImportResult = { added: [], skipped: [] }
    for (const p of planned) {
      if (!p.preview.ready) {
        result.skipped.push({ index: p.preview.index, name: p.preview.name, reason: p.preview.skipReason ?? 'Left out.' })
        continue
      }
      const added = addClientFromList(db, actor, p.values, now)
      result.added.push({ index: p.preview.index, id: added.id, code: added.code, name: added.name })
    }
    return result
  })()
}
