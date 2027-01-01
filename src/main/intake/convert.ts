/**
 * Making an enquiry a client, once (block 11C, 08 §6; docs/04_TRD.md §9.20).
 * Owned by the intake domain.
 *
 * The client's record is made only now, when the practice takes the client
 * on. It gets what the enquiry holds: its details, the person to speak to as
 * its first contact, what they asked for as its notes, and whoever owned the
 * enquiry to look after it. Its status is Onboarding. The timeline's
 * messages, calls, meetings and notes become the client's communications,
 * with the times and the people they had, and the enquiry's folder becomes
 * the client's. The enquiry stays, won, with its steps and the client's name.
 *
 * What was kept encrypted with it goes into the client's encrypted store. Its
 * proposals go with it, and the services of the one it accepted go on the
 * client's record (block 11H).
 *
 * All of it or none of it. The disk can't take part in a transaction, so the
 * kept files are copied into the store first (the messages domain's part,
 * messages-keeper.ts), then the folder is moved (files/hand-over.ts), where a
 * file open in Word stops everything before anything is written, and the rest
 * is one transaction. If that is refused, the folder goes back and the copies
 * go.
 */
import type { ConvertedEnquiry, ConvertEnquiryInput } from '@shared/contracts/intake'
import { CLIENT_TYPES } from '@shared/domain/clients'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { log } from '../app/logger'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { handOver, takeOver, type HandOverDeps } from '../files/hand-over'
import { codeOf } from '../files/location'
import { conflict, invalid } from '../ipc/errors'
import { optionalOneOf, record, requiredId } from '../ipc/input'
import { addClientFrom } from '../records/clients/clients'
import { checkedCode, peekNextCode } from '../records/clients/codes'
import { saveContact } from '../records/clients/contacts'
import { enquiryFor } from './access'
import { getEnquiry, requireOpen } from './enquiries'
import { passLetters } from './letters/course'
import { messagesKeeper, type KeptForClient } from './messages-keeper'
import { writeEntry } from './timeline'

/** What this needs of the PC: where the client folders are, or null when they can't be reached. Asked only when the enquiry has a folder. */
export type FindPlace = () => Promise<HandOverDeps | null>

/** The enquiries being converted now: asked for twice at once, one is made a client once. */
const converting = new Set<number>()

/** Who looks after the client: the enquiry's owner, while they can still sign in. */
function carerOf(db: Db, enquiry: EnquiriesRow): number | null {
  return (db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').pluck().get(enquiry.owner_id) as number | undefined) ?? null
}

/** Turns the timeline into the client's communications, all but the enquiry's own steps, and gives how many there were. */
function moveTimeline(db: Db, enquiryId: number, clientId: number): number {
  const moved = db
    .prepare(
      `INSERT INTO communications (client_id, channel, direction, subject, body, status, happened_at, duration_minutes, author_id, created_at, updated_at, created_by, updated_by)
       SELECT ?, kind, direction, subject, body, 'logged', happened_at, duration_minutes, author_id, created_at, updated_at, created_by, updated_by
         FROM enquiry_entries WHERE enquiry_id = ? AND kind <> 'step' ORDER BY happened_at, id`
    )
    .run(clientId, enquiryId).changes
  db.prepare("DELETE FROM enquiry_entries WHERE enquiry_id = ? AND kind <> 'step'").run(enquiryId)
  return moved
}

/** The conversion itself, inside one transaction. `folderName` is the name the folder now has, or null when the enquiry has none. */
function convert(db: Db, actor: Actor, id: number, given: { type: string | null; code: string }, folderName: string | null, kept: KeptForClient | null, now: Date): ConvertedEnquiry {
  // Read again: the disk may have been waited for since it was first read.
  const enquiry = enquiryFor(db, actor, id)
  requireOpen(enquiry)
  const { notes, ...client } = addClientFrom(
    db,
    actor,
    'enquiry',
    { name: enquiry.name, type: given.type ?? enquiry.type, status: 'onboarding', code: given.code, email: enquiry.email, phone: enquiry.phone, companyNumber: enquiry.company_number, notes: enquiry.wants, assignedToId: carerOf(db, enquiry) },
    now
  )
  if (enquiry.contact_name !== null) saveContact(db, actor, { clientId: client.id, values: { name: enquiry.contact_name, role: 'contact', email: enquiry.email, phone: enquiry.phone } }, now)
  const entries = moveTimeline(db, id, client.id)
  if (enquiry.folder_id !== null && folderName !== null) takeOver(db, enquiry.folder_id, client.id, folderName, actor, now)
  const files = kept?.give(client.id, now) ?? 0
  const letters = passLetters(db, actor, id, client.id, now)
  // The folder is the client's now, so the enquiry names it no more.
  db.prepare("UPDATE enquiries SET status = 'won', client_id = ?, won_at = ?, folder_id = NULL WHERE id = ?").run(client.id, now.toISOString(), id)
  writeEntry(db, { enquiryId: id, kind: 'step', movedTo: 'won', happenedAt: now.toISOString(), authorId: actor.id }, actor.id, now)
  recordChange(db, actor, { action: 'enquiries.convert', entity: 'enquiry', entityId: id, clientId: client.id, summary: 'Made an enquiry a client', after: { entries, folder: folderName !== null, keptFiles: files } }, now)
  return { enquiry: getEnquiry(db, actor, id), client, notes: [...notes, ...letters, ...(kept?.notes ?? [])] }
}

/** Makes an open enquiry a client. Refused in words, with nothing changed, when any part of it can't be done. */
export async function convertEnquiry(db: Db, actor: Actor, req: ConvertEnquiryInput | undefined, findPlace: FindPlace, now: Date): Promise<ConvertedEnquiry> {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The enquiry')
  const enquiry = enquiryFor(db, actor, id)
  requireOpen(enquiry)
  const type = optionalOneOf(body.type, CLIENT_TYPES, 'type', 'The type of client')
  if (type === null && enquiry.type === null) throw invalid('Choose the type of client.', 'type')
  if (converting.has(id)) throw conflict('This enquiry is being made a client already.')
  converting.add(id)
  try {
    // The folder is named after the client, so its code is settled first. A code that is taken is refused here, before anything moves.
    const code = typeof body.code === 'string' && body.code.trim() !== '' ? checkedCode(db, actor, body.code, null) : peekNextCode(db)
    const folderId = enquiry.folder_id
    const kept = (await messagesKeeper()?.converting(db, actor, id, code)) ?? null
    let moved: Awaited<ReturnType<typeof handOver>> | null = null
    try {
      moved = folderId === null ? null : await handOver(db, folderId, { code, name: enquiry.name }, await findPlace())
      const converted = db.transaction(() => convert(db, actor, id, { type, code }, moved?.folderName ?? null, kept, now))()
      kept?.done()
      return converted
    } catch (err) {
      kept?.discard()
      await moved?.undo().catch((undoing: unknown) => log().child('intake').error('An enquiry’s folder couldn’t be put back after its conversion was refused.', { code: codeOf(undoing) }))
      throw err
    }
  } finally {
    converting.delete(id)
  }
}
