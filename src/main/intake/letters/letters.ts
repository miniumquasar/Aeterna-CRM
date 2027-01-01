/**
 * Writing and reading proposals and letters (block 11H, 08 §10;
 * docs/04_TRD.md §9.25). Owned by the intake domain.
 *
 * Whoever sees a client, or works on an enquiry, reaches its letters: staff
 * their own, managers and partners all. A letter is changed only while it is a
 * draft, and its text keeps its merge fields until it is made (make.ts), so
 * that what is made says what the record says that day.
 *
 * The audit log is told which letter of which client was written, and, for an
 * enquiry's, nothing that names the enquirer (docs/04_TRD.md §9.20).
 */
import type { Letter, LetterAddressee, LetterParty, LetterPreview, LetterRow, LetterValues } from '@shared/contracts/letters'
import { annualPence, serviceLabel, type ServiceFrequency } from '@shared/domain/clients'
import { addDays, todayInLondon } from '@shared/domain/dates'
import { LETTER_KINDS, LETTER_KIND_LABELS, LETTER_LIMITS, LETTER_STATES, hasFees, isProposalPast, nextLetterStates, wordingProblem, type LetterKind, type LetterLine, type LetterState } from '@shared/domain/letters'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type ChangeRecord } from '../../access/audit'
import { assertClientAccess, clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { LetterLinesRow, LettersRow } from '../../db/schema.generated'
import { isEmailAddress } from '../../email/message'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { listServices } from '../../records/clients/services'
import { enquiryFor, enquiryScopeSql } from '../access'
import { requireOpen } from '../enquiries'
import { letterSettings, lineOf } from './settings'
import { fillLetter, letterValues, type LetterFacts, type PartyId } from './values'

export type LetterRecord = LettersRow & { client_name: string | null; code: string | null; enquiry_name: string | null; added_by: string | null }

const SELECT = `SELECT l.*, c.name AS client_name, c.code, e.name AS enquiry_name, u.name AS added_by
  FROM letters l LEFT JOIN clients c ON c.id = l.client_id LEFT JOIN enquiries e ON e.id = l.enquiry_id LEFT JOIN users u ON u.id = l.created_by`

export const partyOf = (row: Pick<LettersRow, 'client_id' | 'enquiry_id'>): PartyId => (row.client_id !== null ? { kind: 'client', id: row.client_id } : { kind: 'enquiry', id: row.enquiry_id as number })

/** Refuses unless this person may see whom it is for. */
export function assertPartyAccess(db: Db, actor: Actor, party: PartyId): void {
  if (party.kind === 'client') assertClientAccess(db, actor, party.id)
  else enquiryFor(db, actor, party.id)
}

/** Whom a request names: a client, or for a proposal an enquiry that is open. */
function partyIn(db: Db, actor: Actor, body: Record<string, unknown>, kind: LetterKind): PartyId {
  const enquiryId = optionalInteger(body.enquiryId, 'enquiryId', 'The enquiry', { min: 1 })
  if (enquiryId === null) {
    const party: PartyId = { kind: 'client', id: requiredId(body.clientId, 'clientId', 'The client') }
    assertPartyAccess(db, actor, party)
    return party
  }
  if (kind !== 'proposal') throw invalid(`${kind === 'engagement' ? 'An engagement letter' : 'A clearance letter'} is for a client. Make the enquiry a client first.`, 'enquiryId')
  requireOpen(enquiryFor(db, actor, enquiryId))
  return { kind: 'enquiry', id: enquiryId }
}

/** The letter, if it is there and this person may see whom it is for. */
export function letterFor(db: Db, actor: Actor, id: number): LetterRecord {
  const row = db.prepare(`${SELECT} WHERE l.id = ?`).get(id) as LetterRecord | undefined
  if (!row) throw notFound('That letter is no longer there.')
  assertPartyAccess(db, actor, partyOf(row))
  return row
}

export const linesOf = (db: Db, letterId: number): LetterLine[] =>
  (db.prepare('SELECT * FROM letter_lines WHERE letter_id = ? ORDER BY position').all(letterId) as LetterLinesRow[]).map((l) => ({
    service: l.service, label: l.label, about: l.about, frequency: l.frequency as ServiceFrequency, feePence: l.fee_pence
  }))

const toParty = (row: LetterRecord): LetterParty => ({ ...partyOf(row), name: row.client_name ?? row.enquiry_name ?? '', code: row.code })
const addressee = (row: LettersRow): LetterAddressee | null => (row.kind === 'clearance' ? { name: row.to_name ?? '', email: row.to_email, address: row.to_address } : null)
export const factsOf = (row: LettersRow): LetterFacts => ({ kind: row.kind as LetterKind, party: partyOf(row), validUntil: row.valid_until, to: addressee(row) })
const isPast = (row: LettersRow, now: Date): boolean => isProposalPast({ kind: row.kind as LetterKind, state: row.state as LetterState, validUntil: row.valid_until }, todayInLondon(now))

export function getLetter(db: Db, actor: Actor, id: number, now: Date): Letter {
  const row = letterFor(db, actor, id)
  const kind = row.kind as LetterKind
  const state = row.state as LetterState
  return {
    id: row.id, kind, party: toParty(row), title: row.title, body: row.body, lines: linesOf(db, id), plusVat: row.plus_vat === 1, validUntil: row.valid_until, to: addressee(row), state, past: isPast(row, now),
    file: row.file_name === null ? null : { id: row.client_file_id, name: row.file_name },
    answer: row.answer_file_name === null && row.answer_note === null ? null : { fileId: row.answer_file_id, name: row.answer_file_name, note: row.answer_note },
    madeAt: row.made_at, sentOn: row.sent_on, closedOn: row.closed_on, next: nextLetterStates(kind, state), addedBy: row.added_by, addedAt: row.created_at, updatedAt: row.updated_at
  }
}

/** How many letters that were made there are of this client, which keep the client's record from being deleted. */
export const countMadeFor = (db: Db, clientId: number): number => Number(db.prepare("SELECT count(*) FROM letters WHERE client_id = ? AND state <> 'draft'").pluck().get(clientId))
/** How many letters this person wrote, whatever became of them: what keeps their own (05_Schema.md §7.5). */
export const countWrittenBy = (db: Db, userId: number): number => Number(db.prepare('SELECT count(*) FROM letters WHERE created_by = ?').pluck().get(userId))

/** The letters this person may see: a client's or an enquiry's, all of them; or everybody's, the open ones where nothing else is asked. */
export function listLetters(db: Db, actor: Actor, req: unknown, now: Date): LetterRow[] {
  const body = record(req ?? {})
  const clientId = optionalInteger(body.clientId, 'clientId', 'The client', { min: 1 })
  const enquiryId = optionalInteger(body.enquiryId, 'enquiryId', 'The enquiry', { min: 1 })
  const kind = optionalOneOf(body.kind, LETTER_KINDS, 'kind', 'The kind of letter')
  const state = optionalOneOf(body.state, [...LETTER_STATES, 'open', 'all'] as const, 'state', 'How far it has got') ?? 'open'
  const clients = clientScopeSql(actor, 'c')
  const enquiries = enquiryScopeSql(actor, 'e')
  const where = [`((l.client_id IS NOT NULL AND ${clients.sql}) OR (l.enquiry_id IS NOT NULL AND ${enquiries.sql}))`]
  const params: unknown[] = [...clients.params, ...enquiries.params]
  const and = (sql: string, ...values: unknown[]): void => {
    where.push(sql)
    params.push(...values)
  }
  if (clientId !== null) and('l.client_id = ?', clientId)
  if (enquiryId !== null) and('l.enquiry_id = ?', enquiryId)
  if (kind) and('l.kind = ?', kind)
  if (clientId === null && enquiryId === null && state !== 'all') {
    if (state === 'open') and("l.state IN ('draft', 'ready', 'sent')")
    else and('l.state = ?', state)
  }
  const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY l.updated_at DESC, l.id DESC LIMIT 500`).all(...params) as LetterRecord[]
  return rows.map((row) => {
    const lines = linesOf(db, row.id)
    return {
      id: row.id, kind: row.kind as LetterKind, party: toParty(row), title: row.title, state: row.state as LetterState, past: isPast(row, now),
      yearlyPence: lines.length === 0 ? null : lines.reduce((sum, l) => sum + (annualPence(l.feePence, l.frequency) ?? 0), 0),
      validUntil: row.valid_until, sentOn: row.sent_on, closedOn: row.closed_on, fileId: row.client_file_id, answerFileId: row.answer_file_id, answerNote: row.answer_note, updatedAt: row.updated_at
    }
  })
}

/** What a new letter starts with: the practice's wording, and for an engagement letter the services on the client's record. */
export function startLetter(db: Db, actor: Actor, req: unknown, now: Date): LetterValues {
  const body = record(req)
  const kind = oneOf(body.kind, LETTER_KINDS, 'kind', 'The kind of letter')
  const party = partyIn(db, actor, body, kind)
  const settings = letterSettings(db)
  const { title, body: text } = settings.wording[kind]
  const running = kind === 'engagement' ? listServices(db, actor, party.id).filter((s) => s.active) : []
  // What the fee table says of a service goes with it; what they pay is what their record says.
  const lines = running.map((s): LetterLine => {
    const known = settings.fees.find((f) => f.service === s.service)
    return { service: s.service, label: known?.label ?? serviceLabel(s.service), about: known?.about ?? '', frequency: s.frequency, feePence: s.feePence }
  })
  const last = kind === 'clearance' ? (db.prepare("SELECT * FROM letters WHERE client_id = ? AND kind = 'clearance' ORDER BY id DESC LIMIT 1").get(party.id) as LettersRow | undefined) : undefined
  return {
    title, body: text, lines, plusVat: settings.plusVat, validUntil: kind === 'proposal' ? addDays(todayInLondon(now), settings.openDays) : null,
    to: kind === 'clearance' ? { name: last?.to_name ?? '', email: last?.to_email ?? null, address: last?.to_address ?? null } : null
  }
}

/** What a person wrote, checked. */
function valuesIn(kind: LetterKind, given: unknown): LetterValues {
  const v = record(given)
  const title = requiredText(v.title, 'title', 'The title', { max: LETTER_LIMITS.title })
  if (/[\r\n]/.test(title)) throw invalid('The title is one line.', 'title')
  const body = requiredText(v.body, 'body', 'The text', { max: LETTER_LIMITS.body })
  const problem = wordingProblem(kind, { title, body })
  if (problem) throw invalid(problem.message, problem.field)
  const lines = Array.isArray(v.lines) && hasFees(kind) ? v.lines : []
  if (lines.length > LETTER_LIMITS.lines) throw invalid(`A letter has at most ${LETTER_LIMITS.lines} services.`, 'lines')
  const to = record(v.to ?? {})
  const email = kind === 'clearance' ? optionalText(to.email, 'toEmail', 'Their email address', { max: LETTER_LIMITS.email }) : null
  if (email !== null && !isEmailAddress(email)) throw invalid(`“${email.slice(0, 80)}” isn’t an email address.`, 'toEmail')
  return {
    title, body, lines: lines.map((l) => lineOf(l, 'lines')), plusVat: v.plusVat === true,
    validUntil: kind === 'proposal' ? optionalDate(v.validUntil, 'validUntil', 'The day it is open until') : null,
    to: kind === 'clearance' ? { name: optionalText(to.name, 'toName', 'The previous accountant', { max: LETTER_LIMITS.name }) ?? '', email, address: optionalText(to.address, 'toAddress', 'Their address', { max: LETTER_LIMITS.address }) } : null
  }
}

/** How a letter would read if it were made now. Nothing is stored. */
export function previewLetter(db: Db, actor: Actor, req: unknown, now: Date): LetterPreview {
  const body = record(req)
  const kind = oneOf(body.kind, LETTER_KINDS, 'kind', 'The kind of letter')
  const party = partyIn(db, actor, body, kind)
  const values = valuesIn(kind, body.values)
  return fillLetter(values, letterValues(db, actor, { kind, party, validUntil: values.validUntil, to: values.to }, now))
}

/** One entry for the audit log: about a client by name, and about an enquiry with nothing that says whose it is. `summary` is given what it is: 'a proposal'. */
export function letterChange(row: Pick<LettersRow, 'id' | 'kind' | 'client_id' | 'enquiry_id'>, action: string, summary: (what: string) => string, after?: Record<string, unknown>): ChangeRecord {
  const what = `${row.kind === 'engagement' ? 'an' : 'a'} ${LETTER_KIND_LABELS[row.kind as LetterKind].toLowerCase()}`
  return { action: `letters.${action}`, entity: 'letter', entityId: row.id, clientId: row.client_id, summary: summary(what), ...(after ? { after: { ...after, ...(row.enquiry_id === null ? {} : { enquiry_id: row.enquiry_id }) } } : {}) }
}

/** The draft with this number, to be changed. */
export function draftFor(db: Db, actor: Actor, id: number): LetterRecord {
  const row = letterFor(db, actor, id)
  if (row.state !== 'draft') throw conflict('This letter has been made, so it no longer changes. Write a new one, and withdraw this one.')
  if (row.enquiry_id !== null) requireOpen(enquiryFor(db, actor, row.enquiry_id))
  return row
}

/** Stores a new draft, or changes one. */
export function saveLetter(db: Db, actor: Actor, req: unknown, now: Date): Letter {
  const body = record(req)
  const id = optionalInteger(body.id, 'id', 'The letter', { min: 1 })
  return db.transaction(() => {
    const before = id === null ? null : draftFor(db, actor, id)
    const kind = before ? (before.kind as LetterKind) : oneOf(body.kind, LETTER_KINDS, 'kind', 'The kind of letter')
    const party = before ? partyOf(before) : partyIn(db, actor, body, kind)
    const v = valuesIn(kind, body.values)
    const at = now.toISOString()
    const row = { title: v.title, body: v.body, plusVat: v.plusVat ? 1 : 0, validUntil: v.validUntil, toName: v.to?.name || null, toEmail: v.to?.email ?? null, toAddress: v.to?.address ?? null, at, by: actor.id }
    let letterId: number
    if (before) {
      letterId = before.id
      db.prepare(
        `UPDATE letters SET title = @title, body = @body, plus_vat = @plusVat, valid_until = @validUntil, to_name = @toName, to_email = @toEmail, to_address = @toAddress,
           updated_at = @at, updated_by = @by WHERE id = @id`
      ).run({ ...row, id: letterId })
      db.prepare('DELETE FROM letter_lines WHERE letter_id = ?').run(letterId)
    } else {
      letterId = Number(
        db
          .prepare(
            `INSERT INTO letters (kind, client_id, enquiry_id, title, body, plus_vat, valid_until, to_name, to_email, to_address, created_at, updated_at, created_by, updated_by)
             VALUES (@kind, @clientId, @enquiryId, @title, @body, @plusVat, @validUntil, @toName, @toEmail, @toAddress, @at, @at, @by, @by)`
          )
          .run({ ...row, kind, clientId: party.kind === 'client' ? party.id : null, enquiryId: party.kind === 'enquiry' ? party.id : null }).lastInsertRowid
      )
    }
    const add = db.prepare('INSERT INTO letter_lines (letter_id, position, service, label, about, frequency, fee_pence) VALUES (?, ?, ?, ?, ?, ?, ?)')
    for (const [i, l] of v.lines.entries()) add.run(letterId, i, l.service, l.label, l.about, l.frequency, l.feePence)
    // The text itself is on the letter: the log says that it was written, and what it charges.
    const whose = { client_id: party.kind === 'client' ? party.id : null, enquiry_id: party.kind === 'enquiry' ? party.id : null }
    const services = v.lines.map((l) => ({ service: l.service, frequency: l.frequency, fee_pence: l.feePence }))
    const change = letterChange({ id: letterId, kind, ...whose }, before ? 'change' : 'write', (what) => `${before ? 'Changed' : 'Wrote'} the draft of ${what}`, { services })
    recordChange(db, actor, change, now)
    return getLetter(db, actor, letterId, now)
  })()
}

/** Removes a draft, and says whom it was for. */
export function removeLetter(db: Db, actor: Actor, id: number, now: Date): PartyId {
  return db.transaction(() => {
    const row = letterFor(db, actor, id)
    if (row.state !== 'draft') throw conflict('Only a draft can be removed. Withdraw this one instead.')
    db.prepare('DELETE FROM letters WHERE id = ?').run(id)
    recordChange(db, actor, letterChange(row, 'remove', (what) => `Removed the draft of ${what}`), now)
    return partyOf(row)
  })()
}
