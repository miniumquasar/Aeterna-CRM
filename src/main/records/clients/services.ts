/**
 * The services the practice provides a client, with their fees in pence.
 * Deadlines (compliance) and expected billing (analytics) come from these,
 * so the service keys are fixed (SERVICE_KINDS); a key brought in by an
 * import keeps working and reads in words.
 *
 * A running service of each kind once per client ("Other work" can repeat);
 * an ended one stays on file. Staff work on their own clients' services;
 * every change is in the audit log.
 */
import type {
  ClientService,
  SaveServiceInput,
  ServiceFrequency
} from '@shared/contracts/clients'
import { CLIENT_LIMITS, SERVICE_FREQUENCIES, annualPence, isServiceKey, serviceLabel } from '@shared/domain/clients'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate } from '../../ipc/input'
import { auditChange, boolIf, has, insertRow, onlyChanged, penceIf, record, requiredId, textIf, updateRow, type Row } from './common'
import { announceClientChange } from './hooks'

interface ServiceRow {
  id: number
  client_id: number
  service: string
  frequency: ServiceFrequency
  fee_pence: number | null
  starts_on: string | null
  ends_on: string | null
  active: number
  notes: string | null
}

export const REPEATABLE: ReadonlySet<string> = new Set(['other', 'tax_advice'])

function toService(r: ServiceRow): ClientService {
  return {
    id: r.id,
    clientId: r.client_id,
    service: r.service,
    label: serviceLabel(r.service),
    frequency: r.frequency,
    feePence: r.fee_pence,
    annualPence: annualPence(r.fee_pence, r.frequency),
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    active: r.active === 1,
    notes: r.notes
  }
}

const serviceRow = (db: Db, id: number): ServiceRow | undefined => db.prepare('SELECT * FROM client_services WHERE id = ?').get(id) as ServiceRow | undefined

/** The client's services: running ones first, then by name. */
export function listServices(db: Db, actor: Actor, clientId: number): ClientService[] {
  assertClientAccess(db, actor, clientId)
  const rows = db.prepare('SELECT * FROM client_services WHERE client_id = ?').all(clientId) as ServiceRow[]
  return rows.map(toService).sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label, 'en-GB') || a.id - b.id)
}

export function saveService(db: Db, actor: Actor, req: SaveServiceInput | undefined, now: Date): ClientService {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The service')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : serviceRow(db, id)
    if (id !== null && (!before || before.client_id !== clientId)) throw notFound('That service is no longer on this client’s file.')
    const values: Row = {}
    if (!before || has(v, 'service')) {
      const key = v.service
      // A key from an import stays as it is; a new choice must be one of the practice's services.
      if (!(before && key === before.service) && !isServiceKey(key)) throw invalid('Choose the service from the list.', 'service')
      values.service = key
    }
    if (!before || has(v, 'frequency')) values.frequency = oneOf(v.frequency ?? 'annual', SERVICE_FREQUENCIES, 'frequency', 'How often')
    const fee = penceIf(v, 'feePence', 'The fee')
    if (fee !== undefined) values.fee_pence = fee
    if (has(v, 'startsOn')) values.starts_on = optionalDate(v.startsOn, 'startsOn', 'The start date')
    if (has(v, 'endsOn')) values.ends_on = optionalDate(v.endsOn, 'endsOn', 'The end date')
    const active = boolIf(v, 'active', 'Whether the service is running')
    if (active !== undefined) values.active = active ? 1 : 0
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes

    const will = (k: keyof ServiceRow): unknown => (k in values ? values[k] : before?.[k] ?? null)
    const starts = will('starts_on') as string | null
    const ends = will('ends_on') as string | null
    if (starts && ends && ends < starts) throw invalid('The end date is before the start date.', 'endsOn')
    const key = String(will('service'))
    const running = (will('active') ?? 1) === 1
    if (running && !REPEATABLE.has(key)) {
      const twin = db.prepare('SELECT id FROM client_services WHERE client_id = ? AND service = ? AND active = 1 AND id IS NOT ?').get(clientId, key, id) as { id: number } | undefined
      if (twin) throw conflict(`This client already has ${serviceLabel(key)} running. Change that one instead.`, 'service')
    }

    const changes = before ? onlyChanged(before as unknown as Row, values) : values
    if (before && Object.keys(changes).length === 0) return toService(before)
    const rowId = before ? before.id : insertRow(db, 'client_services', { ...values, client_id: clientId }, actor, now)
    if (before) updateRow(db, 'client_services', before.id, changes, actor, now)
    const after = serviceRow(db, rowId)!
    auditChange(
      db,
      actor,
      {
        action: 'clients.saveService',
        entity: 'client_service',
        entityId: rowId,
        clientId,
        summary: before ? `Changed the service ${serviceLabel(after.service)}` : `Added the service ${serviceLabel(after.service)}`,
        before: before as unknown as Row | null,
        after: after as unknown as Row
      },
      now
    )
    announceClientChange(db, { kind: 'services', clientId }, { actor, now })
    return toService(after)
  })()
}

export function removeService(db: Db, actor: Actor, id: number, now: Date): void {
  const before = serviceRow(db, id)
  if (!before) throw notFound('That service is no longer on the client’s file.')
  assertClientAccess(db, actor, before.client_id)
  db.transaction(() => {
    db.prepare('DELETE FROM client_services WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'clients.removeService', entity: 'client_service', entityId: id, clientId: before.client_id, summary: `Removed the service ${serviceLabel(before.service)}`, before },
      now
    )
    announceClientChange(db, { kind: 'services', clientId: before.client_id }, { actor, now })
  })()
}
