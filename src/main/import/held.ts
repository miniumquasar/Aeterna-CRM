/**
 * The rows the import held back (07 §7): email addresses the workbook never
 * matched to a client, and logins whose client is unknown (never with a
 * password), kept sealed for a partner to attach or discard until their
 * retention date (OD-20). Owned by the import domain.
 *
 *   heldSummary(db, actor, lastPasswords?)
 *       Partners only (OD-19 (a)). How many rows of each kind are in each
 *       state, the soonest day a held row's value is deleted, and, when the
 *       caller hands it the outcome counts of the last passwords preview a
 *       chosen file holds, the logins that preview waits on (needs
 *       permission · no client · switch off; 07 §4.2's tiles); and the
 *       open periods kept as history across the practice, with how many
 *       clients they belong to (the *Historic periods* tile, P5.24a).
 *
 *   heldList(db, actor, { kind, status?, search? })
 *       Partners only. The rows of one kind, in workbook order: where each
 *       came from ("Email_Directory row 212 (EM-0457)"), the workbook's
 *       CLIENT_ID and MATCH_STATUS as written, its state, retention date and
 *       who resolved it when, and the value masked here in the main process
 *       ("j•••@example.org"; "ab•••" for a user ID). The payload is opened
 *       only to mask it: the value, the name on record and the notes never
 *       leave this file. A search matches the source ref, the CLIENT_ID and
 *       an email address's domain only, the parts the screen already shows,
 *       so it can't be used to probe the hidden part of a value.
 *
 *   revealHeld(db, actor, { id }, now)
 *       Partners only (OD-23; the recent password is the channel's, P5.17a).
 *       One row that is still held, opened in clear (07 §4.4): the address
 *       with the name on record and the workbook's words, or the user ID.
 *       The look is recorded ('import.revealHeld', entity 'import_held_row')
 *       with the source ref and the kind word only, never the value (§7.5).
 *       A row no longer held is refused 'conflict'; a value that won't open
 *       with this database's key is refused 'unavailable', and nothing is
 *       recorded, as nothing was shown.
 *
 *   attributeHeld(db, actor, { id, clientId, name? }, now)
 *       Partners only, on a client they may work on (assertClientAccess; 07
 *       §10). One row that is still held, attached to that client. An email
 *       address becomes one of the client's contacts through the clients
 *       domain's saveContact (role 'contact', job title "From the email
 *       directory", the name on record unless a name is given); a contact of
 *       the client's that already holds the address is used instead of a
 *       second one. A login keeps no contact: the next passwords preview
 *       matches its CRED_ID to the client. Either way the row becomes
 *       'attributed' with the client (and the contact), its value deleted,
 *       and who resolved it when. Recorded as 'import.attributeHeld' with
 *       the source ref and the client, never the value (§7.5). A row no
 *       longer held is refused 'conflict'; an address that won't open is
 *       refused 'unavailable'; nothing is changed by a refusal.
 *
 *   attributeMatchedHeld(db, actor, sourceSystem, now)
 *       Run by the pipeline straight after an import's commit, in the same
 *       transaction (07 §7.2, last bullet). Every email row still held whose
 *       EMAIL_ID is now an import_links key for client_contacts (the workbook
 *       has matched the address to a client since, so the import made it a
 *       contact) becomes 'attributed' with that contact and its client, its
 *       value deleted, resolved now by whoever committed the import. Each is
 *       recorded once as 'import.attributeHeld' with the source ref, the
 *       client and after.by 'workbook', never the value (§7.5). A row no
 *       longer held is left as it is, so a person's discard or attachment
 *       stands. Returns how many rows were attributed.
 *
 *   discardHeld(db, actor, { ids }, now)
 *       Partners only. 1 to HELD_DISCARD_MAX ids, each counted once: every
 *       row among them still held becomes 'discarded', its value deleted, and
 *       who resolved it when. Each is recorded ('import.discardHeld', entity
 *       'import_held_row') with the source ref and the kind word, never the
 *       value (§7.5), and one more entry gives the counts. A row no longer
 *       held, or no longer there, is skipped and counted, not refused, so a
 *       list the screen read a moment ago still discards what it can; when
 *       nothing was discarded, nothing is recorded. A re-import never revives
 *       a discarded row: the projector's intent for it is insert-only (§7.2).
 *
 *   expireHeld(db, now)
 *       The retention date (OD-20; 07 §7.4), run by the import.heldExpiry
 *       job. Every row still held whose expires_on is before today (London)
 *       becomes 'expired', its value deleted, resolved now by nobody (the
 *       app did it). One entry ('import.expireHeld', entity
 *       'import_held_row', recorded as the app) gives the count and nothing
 *       else; none is written when nothing expired. A row on its date is
 *       kept. Nobody can extend a date: it is the practice's policy, not a
 *       per-row choice. Returns how many rows expired.
 */
import {
  HELD_DISCARD_MAX,
  HELD_ROW_KINDS,
  HELD_ROW_STATUSES,
  type HeldAttributeInput,
  type HeldAttribution,
  type HeldDiscardInput,
  type HeldDiscardResult,
  type HeldHistoric,
  type HeldListQuery,
  type HeldLoginsWaiting,
  type HeldReveal,
  type HeldRevealInput,
  type HeldRow,
  type HeldRowKind,
  type HeldRowStatus,
  type HeldSummary,
  type HeldValue
} from '@shared/contracts/import'
import { CLIENT_LIMITS } from '@shared/contracts/clients'
import type { WorkbookLoginOutcome } from '@shared/contracts/references'
import { isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR, recordChange } from '../access/audit'
import { assertClientAccess, requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { ImportHeldRowsRow } from '../db/schema.generated'
import { UserFacingError, conflict, invalid, notFound } from '../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredId } from '../ipc/input'
import { clientLabel, saveContact } from '../records/clients'
import { decryptField } from '../security/field-crypto'
import { HELD_PAYLOAD_CONTEXT } from './core/project'

/** What the screen asks of a partner (OD-19 (a)): "Only a partner can see what the import held back." */
const SEE = 'see what the import held back'

/** The longest search a list takes. */
const MAX_SEARCH = 200

const MASK = '•••'

/** At most `keep` leading characters of `text`, and always fewer than all of them, so a mask never shows a whole value. */
function lead(text: string, keep: number): string {
  const chars = Array.from(text)
  return chars.slice(0, Math.max(0, Math.min(keep, chars.length - 1))).join('')
}

/** 'jane@example.org' → 'j•••@example.org': the first character and the domain. Without an @, the first character only. */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@')
  if (at <= 0) return `${lead(address, 1)}${MASK}`
  return `${lead(address.slice(0, at), 1)}${MASK}@${address.slice(at + 1)}`
}

/** 'ab12345' → 'ab•••': the first two characters. */
export function maskUserId(loginId: string): string {
  return `${lead(loginId, 2)}${MASK}`
}

/** The sealed payload opened, or null when there is none or it can't be opened. */
function openPayload(stored: string | null): Record<string, unknown> | null {
  if (!stored) return null
  try {
    const parsed: unknown = JSON.parse(decryptField(stored, HELD_PAYLOAD_CONTEXT) ?? 'null')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** The masked value and, for an email address, its domain (the search's only key into the value). */
function maskedOf(kind: HeldRowKind, stored: string | null): { masked: string | null; domain: string | null } {
  const payload = openPayload(stored)
  if (kind === 'email') {
    const address = textOf(payload?.address)
    if (!address) return { masked: null, domain: null }
    const at = address.lastIndexOf('@')
    return { masked: maskEmail(address), domain: at > 0 ? address.slice(at + 1) : null }
  }
  const loginId = textOf(payload?.loginId)
  return { masked: loginId ? maskUserId(loginId) : null, domain: null }
}

/** "Email_Directory row 212 (EM-0457)". */
export const heldSourceRef = (r: Pick<ImportHeldRowsRow, 'source_sheet' | 'source_row' | 'source_id'>): string => `${r.source_sheet} row ${r.source_row} (${r.source_id})`

const noCounts = (): Record<HeldRowStatus, number> => Object.fromEntries(HELD_ROW_STATUSES.map((s) => [s, 0])) as Record<HeldRowStatus, number>

export function heldSummary(db: Db, actor: Actor, lastPasswords: Record<WorkbookLoginOutcome, number> | null = null): HeldSummary {
  requireRole(actor, 'partner', SEE)
  const counts = Object.fromEntries(HELD_ROW_KINDS.map((k) => [k, noCounts()])) as HeldSummary['counts']
  const grouped = db.prepare('SELECT kind, status, COUNT(*) AS n FROM import_held_rows GROUP BY kind, status').all() as Array<{ kind: HeldRowKind; status: HeldRowStatus; n: number }>
  // The table's CHECKs hold kind and status to the contract's lists.
  for (const g of grouped) counts[g.kind][g.status] = g.n
  const next = db.prepare("SELECT MIN(expires_on) AS next FROM import_held_rows WHERE status = 'held'").get() as { next: CivilDate | null }
  const loginsWaiting: HeldLoginsWaiting | null = lastPasswords ? { needsPermission: lastPasswords.needs_permission, noClient: lastPasswords.unknown_client, switchOff: lastPasswords.switch_off } : null
  // Every client's, whether or not the practice still acts for them, as the client file lists them; a historic row is open by definition (07 §6).
  const historic = db.prepare("SELECT COUNT(*) AS periods, COUNT(DISTINCT client_id) AS clients FROM deadlines WHERE historic = 1 AND status = 'open'").get() as HeldHistoric
  return { counts, nextExpiry: next.next ?? null, loginsWaiting, historic: { periods: historic.periods, clients: historic.clients } }
}

/** A listed row as read, with the name of whoever resolved it; the kind, state and date are the table's own. */
type ListedRow = Pick<ImportHeldRowsRow, 'id' | 'source_sheet' | 'source_row' | 'source_id' | 'client_ref' | 'match_words' | 'payload_enc' | 'resolved_at' | 'resolved_by'> & {
  kind: HeldRowKind
  status: HeldRowStatus
  expires_on: CivilDate
  resolved_by_name: string | null
}

export function heldList(db: Db, actor: Actor, req: HeldListQuery | undefined): HeldRow[] {
  requireRole(actor, 'partner', SEE)
  const body = record(req)
  const kind = oneOf(body.kind, HELD_ROW_KINDS, 'kind', 'The kind of held row')
  const status = optionalOneOf(body.status, HELD_ROW_STATUSES, 'status', 'The state')
  const search = optionalText(body.search, 'search', 'The search', { max: MAX_SEARCH })?.toLowerCase() ?? null
  const rows = db
    .prepare(
      `SELECT h.id, h.kind, h.source_sheet, h.source_row, h.source_id, h.client_ref, h.match_words, h.payload_enc,
              h.status, h.expires_on, h.resolved_at, h.resolved_by, u.name AS resolved_by_name
         FROM import_held_rows h LEFT JOIN users u ON u.id = h.resolved_by
        WHERE h.kind = ? AND (? IS NULL OR h.status = ?)
        ORDER BY h.source_sheet, h.source_row, h.id`
    )
    .all(kind, status, status) as ListedRow[]
  const out: HeldRow[] = []
  for (const r of rows) {
    const sourceRef = heldSourceRef(r)
    const { masked, domain } = maskedOf(kind, r.payload_enc)
    if (search !== null && ![sourceRef, r.client_ref, domain].some((v) => v !== null && v.toLowerCase().includes(search))) continue
    out.push({
      id: r.id,
      kind: r.kind,
      sourceRef,
      clientRef: r.client_ref,
      matchWords: r.match_words,
      status: r.status,
      expiresOn: r.expires_on,
      resolvedAt: r.resolved_at,
      resolvedBy: r.resolved_by !== null && r.resolved_by_name !== null ? { id: r.resolved_by, name: r.resolved_by_name } : null,
      masked
    })
  }
  return out
}

// ── Reveal (07 §4.4) ────────────────────────────────────────────────────────

/** The kind word: what a reveal shows, as the audit log and the screen name it. */
const SHOWN: Record<HeldRowKind, string> = { email: 'email address', login: 'user ID' }

/** Why a row no longer held has nothing to show. */
const NOT_HELD: Record<Exclude<HeldRowStatus, 'held'>, string> = {
  attributed: 'This row has been attached to a client, so the import no longer holds its value.',
  discarded: 'This row was discarded and its value deleted, so there is nothing to show.',
  expired: 'This row’s value was deleted on its retention date, so there is nothing to show.'
}

type RevealRow = Pick<ImportHeldRowsRow, 'id' | 'source_sheet' | 'source_row' | 'source_id' | 'payload_enc'> & { kind: HeldRowKind; status: HeldRowStatus }

/** The opened payload as its kind's value: text kept as text, anything else read as nothing. */
function valueOf(kind: HeldRowKind, payload: Record<string, unknown>): HeldValue {
  if (kind === 'email') {
    return {
      kind,
      address: textOf(payload.address),
      nameOnRecord: textOf(payload.nameOnRecord),
      matchedTo: textOf(payload.matchedTo),
      action: textOf(payload.action),
      source: textOf(payload.source),
      notes: textOf(payload.notes)
    }
  }
  const lastVerified = textOf(payload.lastVerified)
  return { kind, platform: textOf(payload.platform), loginId: textOf(payload.loginId), lastVerified: lastVerified !== null && isCivilDate(lastVerified) ? lastVerified : null, notes: textOf(payload.notes) }
}

export function revealHeld(db: Db, actor: Actor, req: HeldRevealInput | undefined, now: Date): HeldReveal {
  requireRole(actor, 'partner', SEE)
  const id = requiredId(record(req).id, 'id', 'The held row')
  const row = db.prepare('SELECT id, kind, source_sheet, source_row, source_id, payload_enc, status FROM import_held_rows WHERE id = ?').get(id) as RevealRow | undefined
  if (!row) throw notFound('That held row no longer exists.')
  if (row.status !== 'held') throw conflict(NOT_HELD[row.status])
  // The table's CHECK keeps a value while the row is held; one that won't open (or isn't there) has nothing to show.
  const payload = openPayload(row.payload_enc)
  if (!payload) throw new UserFacingError('unavailable', `The held ${SHOWN[row.kind]} couldn’t be opened with this database’s key. Look it up in the workbook instead, and discard the row.`)
  const sourceRef = heldSourceRef(row)
  recordChange(
    db,
    actor,
    { action: 'import.revealHeld', entity: 'import_held_row', entityId: row.id, summary: `Looked at the held ${SHOWN[row.kind]} from ${sourceRef}`, after: { shown: SHOWN[row.kind] } },
    now
  )
  return { id: row.id, sourceRef, value: valueOf(row.kind, payload) }
}

// ── Attribution (07 §7.3) ───────────────────────────────────────────────────

/** What the screen asks of a partner: "Only a partner can attach what the import held back to a client." */
const ATTACH = 'attach what the import held back to a client'

/** The job title an attached address's new contact is given, so the client's file says where it came from. */
export const FROM_EMAIL_DIRECTORY = 'From the email directory'

/** Why a row no longer held can't be attached. */
const NOT_HELD_TO_ATTACH: Record<Exclude<HeldRowStatus, 'held'>, string> = {
  attributed: 'This row is already attached to a client.',
  discarded: 'This row was discarded and its value deleted, so it can’t be attached to a client.',
  expired: 'This row’s value was deleted on its retention date, so it can’t be attached to a client.'
}

/** The client's contact that already holds the address (compared without case or spaces), or null. */
function contactWithAddress(db: Db, clientId: number, address: string): number | null {
  const found = db.prepare('SELECT id FROM client_contacts WHERE client_id = ? AND lower(trim(email)) = lower(?) ORDER BY id LIMIT 1').get(clientId, address.trim()) as { id: number } | undefined
  return found?.id ?? null
}

export function attributeHeld(db: Db, actor: Actor, req: HeldAttributeInput | undefined, now: Date): HeldAttribution {
  requireRole(actor, 'partner', ATTACH)
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The held row')
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const name = optionalText(body.name, 'name', 'The contact’s name', { max: CLIENT_LIMITS.name })
  assertClientAccess(db, actor, clientId)
  return db.transaction((): HeldAttribution => {
    const row = db.prepare('SELECT id, kind, source_sheet, source_row, source_id, payload_enc, status FROM import_held_rows WHERE id = ?').get(id) as RevealRow | undefined
    if (!row) throw notFound('That held row no longer exists.')
    if (row.status !== 'held') throw conflict(NOT_HELD_TO_ATTACH[row.status])
    let contactId: number | null = null
    let contactReused = false
    if (row.kind === 'email') {
      const payload = openPayload(row.payload_enc)
      const address = textOf(payload?.address)
      if (!payload || !address) {
        throw new UserFacingError('unavailable', 'The held email address couldn’t be opened with this database’s key, so it can’t be attached. Add it to the client from the workbook by hand, and discard the row.')
      }
      contactId = contactWithAddress(db, clientId, address)
      contactReused = contactId !== null
      // saveContact refuses a contact without a name ("Enter the contact’s name.", field 'name'), so the screen can ask for one.
      contactId ??= saveContact(db, actor, { clientId, values: { name: name ?? textOf(payload.nameOnRecord) ?? '', role: 'contact', position: FROM_EMAIL_DIRECTORY, email: address } }, now).id
    }
    const at = now.toISOString()
    db.prepare(
      `UPDATE import_held_rows
          SET client_id = ?, contact_id = ?, status = 'attributed', payload_enc = NULL, resolved_at = ?, resolved_by = ?, updated_at = ?, updated_by = ?
        WHERE id = ? AND status = 'held'`
    ).run(clientId, contactId, at, actor.id, at, actor.id, row.id)
    const sourceRef = heldSourceRef(row)
    recordChange(
      db,
      actor,
      {
        action: 'import.attributeHeld',
        entity: 'import_held_row',
        entityId: row.id,
        clientId,
        summary: `Attached the held ${SHOWN[row.kind]} from ${sourceRef} to ${clientLabel(db, clientId)}`,
        after: { status: 'attributed', client_id: clientId, contact_id: contactId }
      },
      now
    )
    return { id: row.id, sourceRef, clientId, contactId, contactReused }
  })()
}

// ── Matched by a later import (07 §7.2) ─────────────────────────────────────

type MatchedRow = Pick<ImportHeldRowsRow, 'id' | 'source_sheet' | 'source_row' | 'source_id'> & { contact_id: number; client_id: number }

export function attributeMatchedHeld(db: Db, actor: Actor, sourceSystem: string, now: Date): number {
  return db.transaction((): number => {
    // A held email's link key is `email:<EMAIL_ID>`; the contact the import makes of a matched address is linked by the EMAIL_ID alone.
    const matched = db
      .prepare(
        `SELECT h.id, h.source_sheet, h.source_row, h.source_id, c.id AS contact_id, c.client_id
           FROM import_held_rows h
           JOIN import_links l ON l.source_system = h.source_system AND l.entity_table = 'client_contacts' AND h.external_key = 'email:' || l.external_key
           JOIN client_contacts c ON c.id = l.entity_id
          WHERE h.source_system = ? AND h.kind = 'email' AND h.status = 'held'
          ORDER BY h.id`
      )
      .all(sourceSystem) as MatchedRow[]
    const settle = db.prepare(
      `UPDATE import_held_rows
          SET client_id = ?, contact_id = ?, status = 'attributed', payload_enc = NULL, resolved_at = ?, resolved_by = ?, updated_at = ?, updated_by = ?
        WHERE id = ? AND status = 'held'`
    )
    const at = now.toISOString()
    for (const row of matched) {
      settle.run(row.client_id, row.contact_id, at, actor.id, at, actor.id, row.id)
      recordChange(
        db,
        actor,
        {
          action: 'import.attributeHeld',
          entity: 'import_held_row',
          entityId: row.id,
          clientId: row.client_id,
          summary: `Attached the held ${SHOWN.email} from ${heldSourceRef(row)} to ${clientLabel(db, row.client_id)}, as the workbook now matches it`,
          after: { status: 'attributed', client_id: row.client_id, contact_id: row.contact_id, by: 'workbook' }
        },
        now
      )
    }
    return matched.length
  })()
}

// ── Discard (07 §7.3) ───────────────────────────────────────────────────────

/** What the screen asks of a partner: "Only a partner can discard what the import held back." */
const DISCARD = 'discard what the import held back'

/** The ids of a discard: whole numbers from 1, each once, at most HELD_DISCARD_MAX of them. */
function discardIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid('Choose the rows to discard first.', 'ids')
  const ids = [...new Set(value)]
  if (ids.length > HELD_DISCARD_MAX) throw invalid(`Choose at most ${HELD_DISCARD_MAX.toLocaleString('en-GB')} rows to discard at a time.`, 'ids')
  for (const id of ids) if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw invalid('Those rows couldn’t be read.', 'ids')
  return ids as number[]
}

const rowsWord = (n: number): string => (n === 1 ? '1 row' : `${n.toLocaleString('en-GB')} rows`)

type DiscardRow = Pick<ImportHeldRowsRow, 'id' | 'source_sheet' | 'source_row' | 'source_id'> & { kind: HeldRowKind; status: HeldRowStatus }

export function discardHeld(db: Db, actor: Actor, req: HeldDiscardInput | undefined, now: Date): HeldDiscardResult {
  requireRole(actor, 'partner', DISCARD)
  const ids = discardIds(record(req).ids)
  return db.transaction((): HeldDiscardResult => {
    const find = db.prepare('SELECT id, kind, source_sheet, source_row, source_id, status FROM import_held_rows WHERE id = ?')
    const clear = db.prepare(
      `UPDATE import_held_rows
          SET status = 'discarded', payload_enc = NULL, resolved_at = ?, resolved_by = ?, updated_at = ?, updated_by = ?
        WHERE id = ? AND status = 'held'`
    )
    const at = now.toISOString()
    let discarded = 0
    let skipped = 0
    for (const id of ids) {
      const row = find.get(id) as DiscardRow | undefined
      if (!row || row.status !== 'held') {
        skipped += 1
        continue
      }
      clear.run(at, actor.id, at, actor.id, row.id)
      recordChange(
        db,
        actor,
        { action: 'import.discardHeld', entity: 'import_held_row', entityId: row.id, summary: `Discarded the held ${SHOWN[row.kind]} from ${heldSourceRef(row)}`, before: { status: 'held' }, after: { status: 'discarded' } },
        now
      )
      discarded += 1
    }
    if (discarded > 0) {
      const left = skipped > 0 ? `; ${rowsWord(skipped)} no longer held, left as ${skipped === 1 ? 'it was' : 'they were'}` : ''
      recordChange(db, actor, { action: 'import.discardHeld', entity: 'import_held_row', entityId: null, summary: `Discarded ${rowsWord(discarded)} the import held back${left}`, after: { discarded, skipped } }, now)
    }
    return { discarded, skipped }
  })()
}

// ── Retention (07 §7.4) ─────────────────────────────────────────────────────

export function expireHeld(db: Db, now: Date): number {
  const today = todayInLondon(now)
  const at = now.toISOString()
  return db.transaction((): number => {
    const expired = db
      .prepare(
        `UPDATE import_held_rows
            SET status = 'expired', payload_enc = NULL, resolved_at = ?, resolved_by = NULL, updated_at = ?, updated_by = NULL
          WHERE status = 'held' AND expires_on < ?`
      )
      .run(at, at, today).changes
    if (expired > 0) {
      recordChange(
        db,
        SYSTEM_ACTOR,
        { action: 'import.expireHeld', entity: 'import_held_row', entityId: null, summary: `Deleted the held values of ${rowsWord(expired)} past ${expired === 1 ? 'its' : 'their'} retention date`, after: { expired } },
        now
      )
    }
    return expired
  })()
}
