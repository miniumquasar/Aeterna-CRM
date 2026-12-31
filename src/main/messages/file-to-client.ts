/**
 * Attaching a held message to a client (block 11C, 08 §6). Owned by the
 * messages domain.
 *
 * The message becomes a communication of the client's, received when it was
 * sent, and each file goes where the person chose (filing.ts): into the
 * client's *Incoming* folder, into the encrypted store as a sealed file under
 * a category, or nowhere. The sender can be remembered for the client, who is
 * then offered first the next time. What is left in the messages domain is
 * that the message was attached, to whom, and which files it brought.
 *
 * The app does the same by itself for an email that is plainly one client's
 * (mail/take.ts): then it is written as done by nobody, and anything that
 * can't be done leaves the message waiting for a person. A person's attaching
 * is not held up by the email itself, which they weren't asked about: when it
 * can't be put in the folder the answer says so.
 */
import type { CommunicationFile } from '@shared/contracts/comms'
import type { FiledToClient, FileToClientInput } from '@shared/contracts/messages'
import { COMMS_LIMITS, type CommDirection, type DocumentCategory } from '@shared/domain/comms'
import type { MessageChannel } from '@shared/domain/messages'
import { recordChange } from '../access/audit'
import { assertClientAccess, personIdOf, type Doer } from '../access/policy'
import type { Db } from '../db/connection'
import type { MessagesRow } from '../db/schema.generated'
import { addFiles, recordSealedCopy, type AddDeps } from '../files/add'
import { makeFirstFolder } from '../files/folders'
import { sameFileOf } from '../files/listing'
import { conflict, UserFacingError } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { fileMessage, recordFilesWith } from '../records/comms/communications'
import type { StoredCopy } from '../records/comms/documents'
import { choicesFor, copyIntoStore, CORRESPONDENCE, emailChoice, placeFor, sourceOf, stillWaits, subFolderFor, writeOut, type Choice, type FilingDeps } from './filing'
import { removeHeld } from './held-files'
import { emailOf, filesOf, requireHeld, senderInWords } from './messages'
import { rememberSender } from './senders'

/** Who a message is from, for the client's conversation: the name with the address or the number, which anyone can check. */
function fromWhom(message: { sender_name: string | null; sender_address: string | null }): string {
  const name = senderInWords(message)
  const address = String(message.sender_address)
  return (name === address ? address : `${name} (${address})`).slice(0, COMMS_LIMITS.withWhom)
}

/** Puts the files that are for the folder there, and gives the first that couldn't be. What the practice sent and the client has already is not put there twice. */
async function intoFolder(db: Db, actor: Doer, message: MessagesRow, clientId: number, subFolder: string, choices: readonly Choice[], place: AddDeps, deps: FilingDeps, now: Date): Promise<{ name: string; reason: string } | undefined> {
  const there = db.prepare("UPDATE message_files SET state = 'filed', client_file_id = ?, updated_at = ? WHERE id = ? AND state = 'held'")
  const toWrite: Choice[] = []
  for (const choice of choices) {
    if (choice.to !== 'folder') continue
    const already = message.direction === 'outgoing' ? sameFileOf(db, clientId, choice.file.sha256) : null
    if (already === null) toWrite.push(choice)
    else {
      there.run(already, now.toISOString(), choice.file.id)
      removeHeld(deps.heldRoot, [choice.file.id])
    }
  }
  if (toWrite.length === 0) return undefined
  const [first] = await writeOut(db, message, toWrite, deps.heldRoot, (files) => addFiles(db, actor, { clientId, subFolder }, files, sourceOf(message), place, now), now)
  return first
}

/** Attaches a held message to a client. Refused in words, with the message still waiting, when any part of it can't be done. */
export async function fileToClient(db: Db, actor: Doer, req: FileToClientInput | undefined, deps: FilingDeps, now: Date): Promise<FiledToClient> {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The message')
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const message = requireHeld(db, actor, id)
  assertClientAccess(db, actor, clientId)
  const choices = choicesFor(filesOf(db, id), body.files)
  const emailItself = emailOf(db, id)

  const place = await placeFor(choices, emailItself, deps)
  let emailNotKept: string | null = null
  if (place) {
    // A client added since the last scan has no folder yet.
    await makeFirstFolder(db, clientId, place, now)
    const first = await intoFolder(db, actor, message, clientId, subFolderFor(message), choices, place, deps, now)
    if (first) throw conflict(stillWaits(first.name, first.reason))
    try {
      emailNotKept = (await intoFolder(db, actor, message, clientId, CORRESPONDENCE, emailChoice(emailItself, place), place, deps, now))?.reason ?? null
    } catch (err) {
      if (!(err instanceof UserFacingError)) throw err
      emailNotKept = err.message
    }
    if (emailNotKept !== null && personIdOf(actor) === null) throw conflict(emailNotKept)
  }
  const code = String(db.prepare('SELECT code FROM clients WHERE id = ?').pluck().get(clientId))
  const copies: Array<Choice & { copy: StoredCopy }> = []
  const at = now.toISOString()
  const by = personIdOf(actor)
  try {
    for (const choice of choices) if (choice.to === 'encrypted') copies.push({ ...choice, copy: await copyIntoStore(db, actor, code, choice.file, deps) })
    db.transaction(() => {
      // Asked again: the files were waited for, and somebody else may have been quicker.
      requireHeld(db, actor, id)
      const filed = db.prepare("UPDATE message_files SET state = 'filed', client_file_id = ?, updated_at = ? WHERE id = ?")
      for (const { file, category, copy } of copies) filed.run(recordSealedCopy(db, actor, { clientId, category: category as DocumentCategory }, copy, sourceOf(message), now), at, file.id)
      const nowhere = choices.filter((choice) => choice.to === 'none')
      for (const { file } of nowhere) db.prepare('DELETE FROM message_files WHERE id = ?').run(file.id)
      if (emailItself) db.prepare("DELETE FROM message_files WHERE id = ? AND state = 'held'").run(emailItself.id)

      const communicationId = fileMessage(
        db,
        actor,
        {
          clientId, channel: message.channel as MessageChannel, direction: message.direction as CommDirection, subject: message.subject, body: message.body?.trim() || '(No text)',
          happenedAt: String(message.sent_at), withWhom: fromWhom(message), messageId: message.source === 'mailbox' ? message.outside_id : null
        },
        now
      )
      const came = db.prepare('SELECT client_file_id AS fileId, file_name AS name, size_bytes AS sizeBytes, part FROM message_files WHERE message_id = ? ORDER BY part DESC, id').all(id) as CommunicationFile[]
      recordFilesWith(db, communicationId, came, now)
      db.prepare(
        "UPDATE messages SET state = 'filed', client_id = @clientId, communication_id = @communicationId, subject = NULL, body = NULL, delete_on = NULL, waits_for = NULL, decided_at = @at, decided_by = @by, updated_at = @at WHERE id = @id"
      ).run({ id, clientId, communicationId, at, by })
      if (body.remember === true && !('kind' in actor)) rememberSender(db, actor, { channel: message.channel as MessageChannel, key: String(message.sender_key), address: String(message.sender_address) }, clientId, now)
      const after = { channel: message.channel, inFolder: choices.length - copies.length - nowhere.length, encrypted: copies.length, notKept: nowhere.length }
      recordChange(db, actor, { action: 'messages.fileToClient', entity: 'message', entityId: id, clientId, summary: by === null ? 'Filed an email with this client' : 'Attached a message to this client', after }, now)
    })()
  } catch (err) {
    for (const { copy } of copies) copy.discard()
    throw err
  }
  removeHeld(deps.heldRoot, [...choices, ...emailChoice(emailItself, null)].map(({ file }) => file.id))
  return { clientId, ...(emailNotKept === null ? {} : { emailNotKept }) }
}
