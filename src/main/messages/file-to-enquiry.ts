/**
 * Attaching a held message to an enquiry, one that is open or a new one made
 * of it (block 11C, 08 §6; OD-151). Owned by the messages domain.
 *
 * The message goes onto the enquiry's timeline, received when it was sent.
 * Each file goes where the person chose (filing.ts): into the enquiry's
 * *Incoming* folder; kept encrypted with the enquiry, under the category it
 * will be stored under once that is a client; or nowhere. A new enquiry is
 * made in the same change as the message is attached, so there is never one
 * without the other.
 *
 * Every file that is not to go nowhere is kept first, in that change, and
 * those for the folder are written there after it. One the folder won't take
 * is therefore not lost and holds nothing up: it stays kept, and the answer
 * says so.
 */
import type { EnquiryInput } from '@shared/contracts/intake'
import type { FiledToEnquiry, FileToEnquiryInput } from '@shared/contracts/messages'
import type { EnquiryEntryKind } from '@shared/domain/intake'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import type { MessagesRow } from '../db/schema.generated'
import { addEnquiryFiles } from '../files/add'
import { enquiryFor } from '../intake/access'
import { requireOpen, saveEnquiry } from '../intake/enquiries'
import { giveFolder } from '../intake/folders'
import { writeEntry } from '../intake/timeline'
import { UserFacingError } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { choicesFor, INCOMING, placeFor, sourceOf, writeOut, type FilingDeps } from './filing'
import { removeHeld } from './held-files'
import { filesOf, requireHeld, senderInWords } from './messages'

/** What a message says of a new enquiry before anybody has typed anything: who sent it, how to answer, and how it came. */
function saidOf(message: MessagesRow): EnquiryInput {
  const from = message.channel === 'whatsapp' ? { source: 'whatsapp' as const, phone: message.sender_address } : { source: 'email' as const, email: message.sender_address }
  return { name: senderInWords(message), ...from }
}

/** Attaches a held message to an enquiry. Refused in words, with nothing changed, or done. */
export async function fileToEnquiry(
  db: Db,
  actor: Actor,
  req: FileToEnquiryInput | undefined,
  deps: Pick<FilingDeps, 'heldRoot' | 'findPlace'>,
  now: Date
): Promise<FiledToEnquiry> {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The message')
  const asked = body.enquiryId === undefined || body.enquiryId === null ? null : requiredId(body.enquiryId, 'enquiryId', 'The enquiry')
  const message = requireHeld(db, actor, id)
  if (asked !== null) requireOpen(enquiryFor(db, actor, asked))
  const choices = choicesFor(filesOf(db, id), body.files)
  const place = await placeFor(choices, deps)

  const at = now.toISOString()
  const nowhere = choices.filter((choice) => choice.to === 'none').map(({ file }) => file.id)
  const enquiryId = db.transaction(() => {
    // Asked again: the place was waited for, and somebody else may have been quicker.
    requireHeld(db, actor, id)
    const enquiryId = asked ?? saveEnquiry(db, actor, { values: { ...saidOf(message), ...record(body.values ?? {}) } }, now).id
    requireOpen(enquiryFor(db, actor, enquiryId))
    const keep = db.prepare("UPDATE message_files SET state = 'kept', category = ?, updated_at = ? WHERE id = ?")
    for (const { file, to, category } of choices) if (to !== 'none') keep.run(category ?? 'general', at, file.id)
    for (const file of nowhere) db.prepare('DELETE FROM message_files WHERE id = ?').run(file)

    const entryId = writeEntry(
      db,
      {
        enquiryId,
        kind: message.channel as EnquiryEntryKind,
        direction: 'incoming',
        subject: message.subject,
        body: message.body?.trim() || '(No text)',
        happenedAt: String(message.sent_at),
        authorId: actor.id
      },
      actor.id,
      now
    )
    db.prepare(
      "UPDATE messages SET state = 'filed', enquiry_id = @enquiryId, enquiry_entry_id = @entryId, subject = NULL, body = NULL, delete_on = NULL, decided_at = @at, decided_by = @by, updated_at = @at WHERE id = @id"
    ).run({ id, enquiryId, entryId, at, by: actor.id })
    recordChange(
      db,
      actor,
      {
        action: 'messages.fileToEnquiry',
        entity: 'enquiry',
        entityId: enquiryId,
        summary: asked === null ? 'Made an enquiry of a message' : 'Attached a message to an enquiry',
        after: { channel: message.channel, files: choices.length - nowhere.length, notKept: nowhere.length }
      },
      now
    )
    return enquiryId
  })()
  removeHeld(deps.heldRoot, nowhere)

  if (!place) return { enquiryId, keptInstead: [] }
  const folderId = giveFolder(db, enquiryFor(db, actor, enquiryId), actor, now)
  try {
    const keptInstead = await writeOut(db, message, choices, deps.heldRoot, (files) => addEnquiryFiles(db, actor, { folderId, subFolder: INCOMING }, files, sourceOf(message), place, now), now)
    return { enquiryId, keptInstead: [...keptInstead] }
  } catch (err) {
    // The folder itself couldn't be made or reached. The message is attached all the same, and its files are kept.
    if (!(err instanceof UserFacingError)) throw err
    return { enquiryId, keptInstead: choices.filter((choice) => choice.to === 'folder').map(({ file }) => ({ name: file.file_name, reason: err.message })) }
  }
}
