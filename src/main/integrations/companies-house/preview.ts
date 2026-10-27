/**
 * Bringing one client record up to date from Companies House: first what
 * would change (the name, company number, company status, incorporation
 * date, year end and address, each with what the record holds and what the
 * register says), then applying the fields the person chose — recorded in
 * the audit log by that person, and announced so deadlines follow the new
 * year end or status.
 */
import { CH_UPDATE_FIELD_LABELS, companyNumber, isUpdateField, type ChApplyInput, type ChApplyResult, type ChUpdateField, type ChUpdateFieldId, type ChUpdatePreview, type CompanyProfile } from '@shared/contracts/integrations'
import { companyStatusLabel } from '@shared/domain/client-status'
import { formatCivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid, notFound } from '../../ipc/errors'
import { regenerateDeadlines } from '../../records/compliance'
import { announceClientChange } from '../../records/clients/hooks'
import { registerStatus } from './watch'

interface ClientForUpdate {
  id: number
  name: string
  code: string
  status: string
  company_number: string | null
  company_status: string | null
  incorporation_date: string | null
  year_end_month: number | null
  year_end_day: number | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
}

const UPPER = new Set(['LLP', 'PLC', 'CIC', 'UK', 'EU', 'IT', 'HR', 'AI', 'CIO', 'SCIO', 'NHS', 'UKCS', 'SE', 'BV', 'GMBH', 'SA', 'AG'])

/** 'ALPHA TRADING (UK) LTD' → 'Alpha Trading (UK) Ltd'. */
export function companyNameCase(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/(^|[\s(\-/.&])([a-z0-9])([a-z0-9'’]*)/g, (_m, sep: string, first: string, rest: string) => {
      const word = `${first}${rest}`
      return `${sep}${UPPER.has(word.toUpperCase()) ? word.toUpperCase() : first.toUpperCase() + rest}`
    })
    // O'Brien and D'Arcy, but Smith's.
    .replace(/\b([A-Z])(['’])([a-z])/g, (_m, a: string, q: string, b: string) => `${a}${q}${b.toUpperCase()}`)
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const yearEndWords = (day: number | null, month: number | null): string | null => (day && month ? `${day} ${MONTHS[month - 1]}` : null)
const addressWords = (a: { line1: string | null; line2: string | null; town: string | null; county: string | null; postcode: string | null; country: string | null }): string | null => {
  const parts = [a.line1, a.line2, a.town, a.county, a.postcode, a.country].filter((v): v is string => !!v && v.trim() !== '')
  return parts.length ? parts.join(', ') : null
}
const clientAddress = (c: ClientForUpdate): Parameters<typeof addressWords>[0] => ({ line1: c.address_line1, line2: c.address_line2, town: c.town, county: c.county, postcode: c.postcode, country: c.country })
const same = (a: string | null, b: string | null): boolean => (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

export function clientForUpdate(db: Db, actor: Actor, clientId: number): ClientForUpdate {
  assertClientAccess(db, actor, clientId)
  const row = db.prepare('SELECT id, name, code, status, company_number, company_status, incorporation_date, year_end_month, year_end_day, address_line1, address_line2, town, county, postcode, country FROM clients WHERE id = ?').get(clientId) as ClientForUpdate | undefined
  if (!row) throw notFound('That client no longer exists.')
  return row
}

/** What applying the register to the client would change, field by field. */
export function previewUpdate(client: ClientForUpdate, profile: CompanyProfile, fetchedAt: string): ChUpdatePreview {
  const chName = companyNameCase(profile.name)
  const chStatus = registerStatus({ status: profile.status, status_detail: profile.statusDetail })
  const ard = profile.accounts.referenceDate
  const chAddress = addressWords(profile.registeredOfficeParts)
  const field = (id: ChUpdateFieldId, from: string | null, to: string | null, changes: boolean): ChUpdateField => ({ field: id, label: CH_UPDATE_FIELD_LABELS[id], from, to, changes })
  const fields: ChUpdateField[] = [
    field('name', client.name, chName, !same(client.name, chName)),
    field('companyNumber', client.company_number, profile.companyNumber, companyNumber(client.company_number) !== profile.companyNumber),
    field('companyStatus', companyStatusLabel(client.company_status), companyStatusLabel(chStatus), !same(client.company_status, chStatus)),
    field('incorporationDate', formatCivilDate(client.incorporation_date, 'short', ''), formatCivilDate(profile.incorporatedOn, 'short', ''), !!profile.incorporatedOn && client.incorporation_date !== profile.incorporatedOn),
    field('yearEnd', yearEndWords(client.year_end_day, client.year_end_month), ard ? yearEndWords(ard.day, ard.month) : null, !!ard && (client.year_end_day !== ard.day || client.year_end_month !== ard.month)),
    field('address', addressWords(clientAddress(client)), chAddress, !!chAddress && !same(addressWords(clientAddress(client)), chAddress))
  ]
  return { clientId: client.id, companyNumber: profile.companyNumber, companyName: profile.name, fields, dissolved: profile.status === 'dissolved', fetchedAt }
}

/** Applies the chosen fields, recording the change as the person's own; returns what changed and the deadlines re-worked. */
export function applyUpdate(db: Db, actor: Actor, req: ChApplyInput | undefined, profile: CompanyProfile, now: Date): ChApplyResult {
  const body = (req && typeof req === 'object' ? req : {}) as Record<string, unknown>
  const clientId = Number(body.clientId)
  if (!Number.isInteger(clientId) || clientId < 1) throw invalid('The client wasn’t given.', 'clientId')
  if (!Array.isArray(body.fields) || !body.fields.every(isUpdateField)) throw invalid('Choose what to update from the list.', 'fields')
  const wanted = new Set(body.fields as ChUpdateFieldId[])
  if (!wanted.size) throw invalid('Choose at least one field to update.', 'fields')
  return db.transaction((): ChApplyResult => {
    const client = clientForUpdate(db, actor, clientId)
    const preview = previewUpdate(client, profile, now.toISOString())
    const values: Record<string, unknown> = {}
    const fields: string[] = []
    const applied: ChUpdateFieldId[] = []
    for (const f of preview.fields) {
      if (!wanted.has(f.field) || !f.changes) continue
      applied.push(f.field)
      switch (f.field) {
        case 'name':
          values.name = companyNameCase(profile.name)
          fields.push('name')
          break
        case 'companyNumber': {
          const other = db.prepare('SELECT id, name, code FROM clients WHERE company_number = ? AND id <> ?').get(profile.companyNumber, clientId) as { id: number; name: string; code: string } | undefined
          if (other) throw invalid(`A client with this company number already exists: ${other.name} (${other.code}).`, 'companyNumber')
          values.company_number = profile.companyNumber
          fields.push('companyNumber')
          break
        }
        case 'companyStatus':
          values.company_status = registerStatus({ status: profile.status, status_detail: profile.statusDetail })
          fields.push('companyStatus')
          break
        case 'incorporationDate':
          values.incorporation_date = profile.incorporatedOn
          fields.push('incorporationDate')
          break
        case 'yearEnd':
          values.year_end_month = profile.accounts.referenceDate!.month
          values.year_end_day = profile.accounts.referenceDate!.day
          fields.push('yearEnd')
          break
        case 'address': {
          const a = profile.registeredOfficeParts
          Object.assign(values, { address_line1: a.line1, address_line2: a.line2, town: a.town, county: a.county, postcode: a.postcode, country: a.country })
          fields.push('address')
          break
        }
      }
    }
    if (!applied.length) return { applied: [], deadlines: { added: 0, removed: 0, updated: 0 } }
    const before = Object.fromEntries(Object.keys(values).map((k) => [k, (client as unknown as Record<string, unknown>)[k] ?? null]))
    const columns = Object.keys(values)
    db.prepare(`UPDATE clients SET ${columns.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({ ...values, __at: now.toISOString(), __by: actor.id, __id: clientId })
    recordChange(
      db,
      actor,
      {
        action: 'clients.update',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `Updated from Companies House: ${applied.map((f) => CH_UPDATE_FIELD_LABELS[f].toLowerCase()).join(', ')}`,
        before,
        after: values
      },
      now
    )
    announceClientChange(db, { kind: 'updated', clientId, fields }, { actor, now })
    const r = regenerateDeadlines(db, clientId, { actor, now })
    return { applied, deadlines: { added: r.added, removed: r.removed, updated: r.updated } }
  })()
}
