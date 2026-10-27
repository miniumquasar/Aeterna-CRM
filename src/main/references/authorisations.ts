/**
 * Agent authorisations: one row per client per tax service (Self
 * Assessment, Corporation Tax, PAYE, CIS, VAT, MTD for Income Tax, trusts,
 * CGT on UK property, Companies House filing…) with how it was asked for,
 * where it stands, its dates, and the code HMRC posted to the client, held
 * sealed in the vault until the authorisation is active. Owned by the
 * references domain.
 *
 *   dates       marking an authorisation active fills in the date it was
 *               authorised; posting a code fills in the date posted and
 *               suggests the expiry (30 days); a request suggests 21 days
 *   the code    stored only while the vault is unlocked, shown only with
 *               the look recorded, cleared once the authorisation is active
 *   evidence    a client with any active authorisation answers the
 *               'signed_64_8' onboarding requirement (authorisationsProvided)
 *   reminders   authorisationNotices() tells the person who looks after the
 *               client (managers when nobody does) when a request or posted
 *               code is past its expiry date, and marks it done once it moves on
 */
import type { PersonRef } from '@shared/contracts/clients'
import type { AgentAuthorisation, AuthorisationCodeReveal, AuthorisationSaveResult, WaitingAuthorisation } from '@shared/contracts/references'
import { liveClientsSql } from '@shared/domain/client-status'
import { addDays, compareDates, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import {
  AUTHORISATION_METHODS,
  AUTHORISATION_METHOD_LABELS,
  AUTHORISATION_STATUSES,
  AUTHORISATION_STATUS_LABELS,
  SUGGESTED_EXPIRY_DAYS,
  WAITING_STATUSES,
  authorisationOverdue,
  authorisationService,
  codeStatusFor,
  isAuthorisationServiceKey,
  type AuthorisationMethod,
  type AuthorisationStatus
} from '@shared/domain/reference-types'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { completeSubject, notify } from '../access/notify'
import { assertClientAccess, clientScopeSql } from '../access/policy'
import type { Db } from '../db/connection'
import { conflict, invalid, notFound } from '../ipc/errors'
import { oneOf, optionalDate, optionalOneOf, optionalText, record, requiredId } from '../ipc/input'
import { LIMITS, isUniqueViolation, nowIso, person } from './common'
import { authorisationCodeAad, openFromVault, sealForVault } from './vault'

interface AuthorisationRow {
  id: number
  client_id: number
  service: string
  method: AuthorisationMethod | null
  status: AuthorisationStatus
  requested_on: string | null
  code_posted_on: string | null
  code_received_on: string | null
  authorised_on: string | null
  expires_on: string | null
  removed_on: string | null
  code_enc: string | null
  code_key_version: number | null
  notes: string | null
  updated_at: string
  updated_by_name: string | null
}

const SELECT = 'SELECT a.*, u.name AS updated_by_name FROM agent_authorisations a LEFT JOIN users u ON u.id = a.updated_by'

export function toAuthorisation(r: AuthorisationRow, today: CivilDate): AgentAuthorisation {
  const service = authorisationService(r.service)
  return {
    id: r.id,
    clientId: r.client_id,
    service: r.service,
    serviceLabel: service?.label ?? r.service,
    serviceShort: service?.short ?? r.service,
    method: r.method,
    methodLabel: r.method ? AUTHORISATION_METHOD_LABELS[r.method] : null,
    status: r.status,
    statusLabel: AUTHORISATION_STATUS_LABELS[r.status],
    requestedOn: r.requested_on,
    codePostedOn: r.code_posted_on,
    codeReceivedOn: r.code_received_on,
    authorisedOn: r.authorised_on,
    expiresOn: r.expires_on,
    removedOn: r.removed_on,
    notes: r.notes,
    codeHeld: r.code_enc !== null,
    codeStatus: codeStatusFor({ status: r.status, codePostedOn: r.code_posted_on, codeReceivedOn: r.code_received_on, expiresOn: r.expires_on }, today),
    overdue: authorisationOverdue(r.status, r.expires_on, today),
    updatedAt: r.updated_at,
    updatedBy: r.updated_by_name
  }
}

const clientName = (db: Db, clientId: number): string => (db.prepare('SELECT name FROM clients WHERE id = ?').get(clientId) as { name: string } | undefined)?.name ?? 'the client'

/** A client's authorisations, active first, then those waiting. */
export function clientAuthorisations(db: Db, clientId: number, now: Date): AgentAuthorisation[] {
  const today = todayInLondon(now)
  const order: Record<AuthorisationStatus, number> = { active: 0, code_posted: 1, requested: 2, expired: 3, not_requested: 4, removed: 5 }
  return (db.prepare(`${SELECT} WHERE a.client_id = ? ORDER BY a.service`).all(clientId) as AuthorisationRow[])
    .map((r) => toAuthorisation(r, today))
    .sort((a, b) => order[a.status] - order[b.status] || a.serviceLabel.localeCompare(b.serviceLabel))
}

export function countAuthorisations(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM agent_authorisations WHERE client_id = ?').get(clientId) as { n: number }).n
}

const view = (r: AuthorisationRow): Record<string, unknown> => ({
  service: r.service,
  method: r.method,
  status: r.status,
  requested_on: r.requested_on,
  code_posted_on: r.code_posted_on,
  code_received_on: r.code_received_on,
  authorised_on: r.authorised_on,
  expires_on: r.expires_on,
  removed_on: r.removed_on,
  code_held: r.code_enc !== null,
  notes: r.notes
})

export function saveAuthorisation(db: Db, actor: Actor, req: unknown, now: Date): AuthorisationSaveResult {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The authorisation')
  const values = record(body.values)
  const before = id ? (db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow | undefined) : undefined
  if (id && !before) throw notFound('That authorisation no longer exists.')
  const clientId = before ? before.client_id : requiredId(values.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const serviceKey = before ? before.service : values.service
  if (!isAuthorisationServiceKey(serviceKey)) throw invalid('Choose the tax service the authorisation is for.', 'service')
  const service = authorisationService(serviceKey)!
  const today = todayInLondon(now)

  const status = 'status' in values || !before ? oneOf(values.status, AUTHORISATION_STATUSES, 'status', 'The status') : before.status
  const method = 'method' in values || !before ? optionalOneOf(values.method, AUTHORISATION_METHODS, 'method', 'How it was asked for') : before.method
  if (method && !service.methods.includes(method)) throw invalid(`${AUTHORISATION_METHOD_LABELS[method]} isn’t how ${service.label} is authorised.`, 'method')
  const date = (key: 'requestedOn' | 'codePostedOn' | 'codeReceivedOn' | 'authorisedOn' | 'expiresOn' | 'removedOn', column: keyof AuthorisationRow, label: string): CivilDate | null =>
    key in values || !before ? optionalDate(values[key], key, label) : ((before[column] as string | null) ?? null)
  let requestedOn = date('requestedOn', 'requested_on', 'The date it was requested')
  let codePostedOn = date('codePostedOn', 'code_posted_on', 'The date the code was posted')
  const codeReceivedOn = date('codeReceivedOn', 'code_received_on', 'The date the code was received')
  let authorisedOn = date('authorisedOn', 'authorised_on', 'The date it was authorised')
  let expiresOn = date('expiresOn', 'expires_on', 'The expiry date')
  let removedOn = date('removedOn', 'removed_on', 'The date it was removed')
  const notes = 'notes' in values || !before ? optionalText(values.notes, 'notes', 'The notes', { max: LIMITS.notes }) : before.notes

  // The dates a status implies, when the form left them out.
  if (status === 'requested' && !requestedOn) requestedOn = today
  if (status === 'code_posted' && !codePostedOn) codePostedOn = today
  if (status === 'active' && !authorisedOn) authorisedOn = today
  if (status === 'removed' && !removedOn) removedOn = today
  // A request or posted code that is new gets the usual expiry suggested (21 or 30 days), unless one was given.
  if ((status === 'code_posted' || status === 'requested') && !expiresOn && before?.status !== status) {
    const from = status === 'code_posted' ? codePostedOn : requestedOn
    const days = SUGGESTED_EXPIRY_DAYS[status]
    if (from && days) expiresOn = addDays(from, days)
  }
  if (codeReceivedOn && !codePostedOn) throw invalid('Enter the date the code was posted as well.', 'codePostedOn')
  if (codeReceivedOn && codePostedOn && compareDates(codeReceivedOn, codePostedOn) < 0) throw invalid('The code can’t be received before it was posted.', 'codeReceivedOn')
  if (requestedOn && expiresOn && compareDates(expiresOn, requestedOn) < 0) throw invalid('The expiry date is before the request date.', 'expiresOn')
  if (codePostedOn && expiresOn && compareDates(expiresOn, codePostedOn) < 0) throw invalid('The expiry date is before the date the code was posted.', 'expiresOn')
  if (requestedOn && authorisedOn && compareDates(authorisedOn, requestedOn) < 0) throw invalid('The authorisation can’t come before the request.', 'authorisedOn')
  for (const [field, value] of [
    ['requestedOn', requestedOn],
    ['codePostedOn', codePostedOn],
    ['codeReceivedOn', codeReceivedOn],
    ['authorisedOn', authorisedOn],
    ['removedOn', removedOn]
  ] as const) {
    if (value && compareDates(value, today) > 0) throw invalid('That date is in the future.', field)
  }
  return db.transaction((): AuthorisationSaveResult => {
    let saved: number
    const fields = { method, status, requested_on: requestedOn, code_posted_on: codePostedOn, code_received_on: codeReceivedOn, authorised_on: authorisedOn, expires_on: expiresOn, removed_on: removedOn, notes, at: nowIso(now), by: actor.id }
    try {
      if (before) {
        db.prepare(
          `UPDATE agent_authorisations SET method = @method, status = @status, requested_on = @requested_on, code_posted_on = @code_posted_on, code_received_on = @code_received_on,
             authorised_on = @authorised_on, expires_on = @expires_on, removed_on = @removed_on, notes = @notes, updated_at = @at, updated_by = @by WHERE id = @id`
        ).run({ ...fields, id: before.id })
        saved = before.id
      } else {
        saved = Number(
          db
            .prepare(
              `INSERT INTO agent_authorisations (client_id, service, method, status, requested_on, code_posted_on, code_received_on, authorised_on, expires_on, removed_on, notes, created_at, updated_at, created_by, updated_by)
               VALUES (@client_id, @service, @method, @status, @requested_on, @code_posted_on, @code_received_on, @authorised_on, @expires_on, @removed_on, @notes, @at, @at, @by, @by)`
            )
            .run({ ...fields, client_id: clientId, service: service.key }).lastInsertRowid
        )
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`${clientName(db, clientId)} already has a ${service.label} authorisation. Edit that one instead.`)
      throw err
    }
    const after = db.prepare(`${SELECT} WHERE a.id = ?`).get(saved) as AuthorisationRow
    recordChange(
      db,
      actor,
      {
        action: before ? 'references.updateAuthorisation' : 'references.addAuthorisation',
        entity: 'agent_authorisation',
        entityId: saved,
        clientId,
        summary: `${before ? 'Changed' : 'Added'} the ${service.label} authorisation of ${clientName(db, clientId)}: ${AUTHORISATION_STATUS_LABELS[status].toLowerCase()}`,
        before: before ? view(before) : undefined,
        after: view(after)
      },
      now
    )
    if (!WAITING_STATUSES.has(status)) completeSubject(db, authorisationSubjectKey(saved), now)
    const authorisation = toAuthorisation(after, today)
    let note: string | null = null
    if (status === 'active') note = `HMRC now deals with the practice for ${service.label}.`
    else if (status === 'code_posted' && expiresOn) note = `The code must be used by ${formatCivilDate(expiresOn)}, or HMRC will need to post another.`
    else if (status === 'requested' && expiresOn) note = `The request stands until ${formatCivilDate(expiresOn)}.`
    return { authorisation, note }
  })()
}

export function removeAuthorisation(db: Db, actor: Actor, req: unknown, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The authorisation')
  const before = db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow | undefined
  if (!before) throw notFound('That authorisation no longer exists.')
  assertClientAccess(db, actor, before.client_id)
  db.transaction(() => {
    db.prepare('DELETE FROM agent_authorisations WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'references.removeAuthorisation', entity: 'agent_authorisation', entityId: id, clientId: before.client_id, summary: `Removed the ${authorisationService(before.service)?.label ?? before.service} authorisation record of ${clientName(db, before.client_id)}`, before: view(before) },
      now
    )
    completeSubject(db, authorisationSubjectKey(id), now)
  })()
}

// ── The posted code ─────────────────────────────────────────────────────────

/** Stores (or with null, clears) the code HMRC posted to the client, sealed in the vault. */
export function setAuthorisationCode(db: Db, actor: Actor, req: unknown, now: Date): AgentAuthorisation {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The authorisation')
  const row = db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow | undefined
  if (!row) throw notFound('That authorisation no longer exists.')
  assertClientAccess(db, actor, row.client_id)
  const code = optionalText(body.code, 'code', 'The code', { max: LIMITS.code })
  const today = todayInLondon(now)
  const service = authorisationService(row.service)?.label ?? row.service
  if (!code) {
    db.transaction(() => {
      db.prepare('UPDATE agent_authorisations SET code_enc = NULL, code_key_version = NULL, updated_at = ?, updated_by = ? WHERE id = ?').run(nowIso(now), actor.id, id)
      recordChange(db, actor, { action: 'references.clearAuthorisationCode', entity: 'agent_authorisation', entityId: id, clientId: row.client_id, summary: `Cleared the posted ${service} code of ${clientName(db, row.client_id)}` }, now)
    })()
  } else {
    const compact = code.replace(/\s+/g, '').toUpperCase()
    const { sealed, keyVersion } = sealForVault(db, authorisationCodeAad(id), compact, now)
    // The client has passed the code on, so it was posted and received.
    const status: AuthorisationStatus = row.status === 'not_requested' || row.status === 'requested' ? 'code_posted' : row.status
    const codePostedOn = row.code_posted_on ?? today
    const codeReceivedOn = row.code_received_on ?? today
    const expiresOn = status !== row.status ? addDays(codePostedOn, SUGGESTED_EXPIRY_DAYS.code_posted ?? 30) : row.expires_on
    db.transaction(() => {
      db.prepare('UPDATE agent_authorisations SET code_enc = ?, code_key_version = ?, status = ?, code_posted_on = ?, code_received_on = ?, expires_on = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(
        sealed,
        keyVersion,
        status,
        codePostedOn,
        codeReceivedOn,
        expiresOn,
        nowIso(now),
        actor.id,
        id
      )
      recordChange(
        db,
        actor,
        { action: 'references.setAuthorisationCode', entity: 'agent_authorisation', entityId: id, clientId: row.client_id, summary: `Stored the posted ${service} code of ${clientName(db, row.client_id)} in the vault`, before: view(row), after: view(db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow) },
        now
      )
    })()
  }
  return toAuthorisation(db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow, today)
}

/** Shows the posted code, recording the look. */
export function revealAuthorisationCode(db: Db, actor: Actor, req: unknown, now: Date): AuthorisationCodeReveal {
  const id = requiredId(record(req).id, 'id', 'The authorisation')
  const row = db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AuthorisationRow | undefined
  if (!row) throw notFound('That authorisation no longer exists.')
  assertClientAccess(db, actor, row.client_id)
  if (!row.code_enc || row.code_key_version === null) throw notFound('No code is stored for this authorisation.')
  const code = openFromVault(db, authorisationCodeAad(id), row.code_enc, row.code_key_version, now)
  if (code === null) throw conflict('This code can’t be opened: it was sealed under an earlier passphrase or the stored copy was changed. Enter it again to replace it.')
  recordChange(db, actor, { action: 'references.revealAuthorisationCode', entity: 'agent_authorisation', entityId: id, clientId: row.client_id, summary: `Looked at the posted ${authorisationService(row.service)?.label ?? row.service} code of ${clientName(db, row.client_id)}` }, now)
  return { code }
}

// ── Across the practice ─────────────────────────────────────────────────────

interface WaitingRow extends AuthorisationRow {
  client_code: string
  client_name: string
  assigned_to: number | null
  assignee_name: string | null
}

/** Requests and posted codes still waiting on current clients, soonest expiry first. Staff: their own clients. */
export function waitingAuthorisations(db: Db, actor: Actor, now: Date): WaitingAuthorisation[] {
  const today = todayInLondon(now)
  const scope = clientScopeSql(actor, 'c')
  const rows = db
    .prepare(
      `SELECT a.*, u.name AS updated_by_name, c.code AS client_code, c.name AS client_name, c.assigned_to, s.name AS assignee_name
       FROM agent_authorisations a JOIN clients c ON c.id = a.client_id
       LEFT JOIN users u ON u.id = a.updated_by LEFT JOIN users s ON s.id = c.assigned_to
       WHERE a.status IN ('requested', 'code_posted') AND ${liveClientsSql('c')} AND ${scope.sql}
       ORDER BY a.expires_on IS NULL, a.expires_on, c.name COLLATE NOCASE`
    )
    .all(...scope.params) as WaitingRow[]
  return rows.map((r) => ({ ...toAuthorisation(r, today), client: { id: r.client_id, code: r.client_code, name: r.client_name }, assignee: person(r.assigned_to, r.assignee_name) }))
}

/** Of these clients, the ones with an active authorisation: the 'signed_64_8' onboarding requirement. */
export function authorisationsProvided(db: Db, clientIds: readonly number[]): ReadonlySet<number> {
  if (clientIds.length === 0) return new Set()
  const rows = db.prepare("SELECT DISTINCT client_id FROM agent_authorisations WHERE status = 'active' AND client_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(clientIds)) as Array<{ client_id: number }>
  return new Set(rows.map((r) => r.client_id))
}

export const authorisationSubjectKey = (id: number): string => `authorisation:${id}`

/**
 * Raises a notification for each request or posted code past its expiry
 * date, to the person who looks after the client (managers when nobody
 * does); marks it done once the authorisation moves on. Returns how many
 * are overdue.
 */
export function authorisationNotices(db: Db, now: Date): number {
  const today = todayInLondon(now)
  const rows = db
    .prepare(
      `SELECT a.*, NULL AS updated_by_name, c.name AS client_name, c.assigned_to FROM agent_authorisations a JOIN clients c ON c.id = a.client_id
       WHERE a.status IN ('requested', 'code_posted') AND ${liveClientsSql('c')}`
    )
    .all() as Array<AuthorisationRow & { client_name: string; assigned_to: number | null }>
  let overdue = 0
  for (const r of rows) {
    const subject = authorisationSubjectKey(r.id)
    if (!authorisationOverdue(r.status, r.expires_on, today)) {
      completeSubject(db, subject, now)
      continue
    }
    overdue += 1
    const service = authorisationService(r.service)?.label ?? r.service
    const who: { recipientId: number } | { audience: 'managers' } = r.assigned_to ? { recipientId: r.assigned_to } : { audience: 'managers' }
    notify(
      db,
      {
        ...who,
        kind: 'references.authorisationOverdue',
        severity: 'warning',
        title: `${r.client_name}: ${service} ${r.status === 'code_posted' ? 'code' : 'authorisation request'} overdue`,
        body: `${r.status === 'code_posted' ? 'The code HMRC posted' : 'The request'} ran out on ${formatCivilDate(r.expires_on)} without being used. Ask for it again, or mark the authorisation expired.`,
        subjectKey: subject,
        clientId: r.client_id,
        route: 'clientFile',
        routeParams: { clientId: r.client_id, tab: 'references' }
      },
      now
    )
  }
  return overdue
}

export type { PersonRef }
