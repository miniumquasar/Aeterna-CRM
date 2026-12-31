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
 */
import type { FileToClientInput } from '@shared/contracts/messages'
import { COMMS_LIMITS, type DocumentCategory } from '@shared/domain/comms'
import type { MessageChannel } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess } from '../access/policy'
import type { Db } from '../db/connection'
import { addFiles, recordSealedCopy } from '../files/add'
import { conflict } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { logCommunication } from '../records/comms/communications'
import type { StoredCopy } from '../records/comms/documents'
import { choicesFor, copyIntoStore, INCOMING, placeFor, sourceOf, stillWaits, writeOut, type Choice, type FilingDeps } from './filing'
import { removeHeld } from './held-files'
import { filesOf, requireHeld, senderInWords } from './messages'
import { rememberSender } from './senders'

/** Who a message is from, for the client's conversation: the name with the address or the number, which anyone can check. */
function fromWhom(message: { sender_name: string | null; sender_address: string | null }): string {
  const name = senderInWords(message)
  const address = String(message.sender_address)
  return (name === address ? address : `${name} (${address})`).slice(0, COMMS_LIMITS.withWhom)
}

/** Attaches a held message to a client. Refused in words, with the message still waiting, when any part of it can't be done. */
export async function fileToClient(db: Db, actor: Actor, req: FileToClientInput | undefined, deps: FilingDeps, now: Date): Promise<{ clientId: number }> {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The message')
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const message = requireHeld(db, actor, id)
  assertClientAccess(db, actor, clientId)
  const choices = choicesFor(filesOf(db, id), body.files)

  const place = await placeFor(choices, deps)
  if (place) {
    const [first] = await writeOut(db, message, choices, deps.heldRoot, (files) => addFiles(db, actor, { clientId, subFolder: INCOMING }, files, sourceOf(message), place, now), now)
    if (first) throw conflict(stillWaits(first.name, first.reason))
  }
  const code = String(db.prepare('SELECT code FROM clients WHERE id = ?').pluck().get(clientId))
  const copies: Array<Choice & { copy: StoredCopy }> = []
  const at = now.toISOString()
  try {
    for (const choice of choices) if (choice.to === 'encrypted') copies.push({ ...choice, copy: await copyIntoStore(db, actor, code, choice.file, deps) })
    db.transaction(() => {
      // Asked again: the files were waited for, and somebody else may have been quicker.
      requireHeld(db, actor, id)
      const filed = db.prepare("UPDATE message_files SET state = 'filed', client_file_id = ?, updated_at = ? WHERE id = ?")
      for (const { file, category, copy } of copies) filed.run(recordSealedCopy(db, actor, { clientId, category: category as DocumentCategory }, copy, sourceOf(message), now), at, file.id)
      const nowhere = choices.filter((choice) => choice.to === 'none')
      for (const { file } of nowhere) db.prepare('DELETE FROM message_files WHERE id = ?').run(file.id)

      const said = logCommunication(
        db,
        actor,
        { clientId, channel: message.channel, direction: 'incoming', subject: message.subject, body: message.body?.trim() || '(No text)', happenedAt: message.sent_at, withWhom: fromWhom(message) },
        now
      )
      db.prepare(
        "UPDATE messages SET state = 'filed', client_id = @clientId, communication_id = @communicationId, subject = NULL, body = NULL, delete_on = NULL, decided_at = @at, decided_by = @by, updated_at = @at WHERE id = @id"
      ).run({ id, clientId, communicationId: said.id, at, by: actor.id })
      if (body.remember === true) rememberSender(db, actor, { channel: message.channel as MessageChannel, key: String(message.sender_key), address: String(message.sender_address) }, clientId, now)
      const after = { channel: message.channel, inFolder: choices.length - copies.length - nowhere.length, encrypted: copies.length, notKept: nowhere.length }
      recordChange(db, actor, { action: 'messages.fileToClient', entity: 'message', entityId: id, clientId, summary: 'Attached a message to this client', after }, now)
    })()
  } catch (err) {
    for (const { copy } of copies) copy.discard()
    throw err
  }
  removeHeld(deps.heldRoot, choices.map(({ file }) => file.id))
  return { clientId }
}
