/**
 * Letting go of messages (block 11C, 08 §6; docs/04_TRD.md §9.21). Owned by
 * the messages domain.
 *
 * A message goes when a person dismisses it, when its sender is blocked, when
 * its day comes and nobody has acted, and when the enquiry it was attached to
 * is erased. What is left of it each time is the same: that something with
 * this outside id came on this channel, and when it was let go, so that
 * reading the same mailbox again doesn't bring it back. Its sender, its text
 * and its files are deleted, for good.
 *
 * The records go in one change, and the encrypted files after it: a file the
 * disk won't let go of is named by nothing, and is cleared away the next day
 * (clearStray(), held-files.ts).
 */
import type { CivilDate } from '@shared/domain/dates'
import { todayInLondon } from '@shared/domain/dates'
import type { MessageChannel } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR } from '../access/audit'
import type { Db } from '../db/connection'
import type { MessagesKeeper } from '../intake/messages-keeper'
import { record, requiredId } from '../ipc/input'
import { clearStray, removeHeld } from './held-files'
import { DELETE_ON, requireHeld, waitingFrom } from './messages'
import { blockSenderOf } from './senders'

/** Leaves nothing of these messages but their channel and their outside id, and gives the numbers of the files the disk still has of them. Run inside a transaction. */
export function letGoOf(db: Db, ids: readonly number[], by: number | null, now: Date): number[] {
  const at = now.toISOString()
  const filesOnDisk = db.prepare("SELECT id FROM message_files WHERE message_id = ? AND state IN ('held', 'kept')").pluck()
  const dropFiles = db.prepare('DELETE FROM message_files WHERE message_id = ?')
  const empty = db.prepare(
    `UPDATE messages SET state = 'dismissed', sender_name = NULL, sender_address = NULL, sender_key = NULL, subject = NULL, body = NULL, sent_at = NULL, delete_on = NULL,
       client_id = NULL, enquiry_id = NULL, communication_id = NULL, enquiry_entry_id = NULL, decided_at = @at, decided_by = @by, updated_at = @at WHERE id = @id`
  )
  const onDisk: number[] = []
  for (const id of ids) {
    onDisk.push(...(filesOnDisk.all(id) as number[]))
    dropFiles.run(id)
    empty.run({ id, at, by })
  }
  return onDisk
}

/** Dismisses a message: it and its files are deleted. */
export function dismissMessage(db: Db, actor: Actor, req: { id: number } | undefined, heldRoot: string, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The message')
  const files = db.transaction(() => {
    const { channel } = requireHeld(db, actor, id)
    const onDisk = letGoOf(db, [id], actor.id, now)
    recordChange(db, actor, { action: 'messages.dismiss', entity: 'message', entityId: id, summary: 'Dismissed a message from the review list', before: { channel, files: onDisk.length } }, now)
    return onDisk
  })()
  removeHeld(heldRoot, files)
}

/** Blocks the sender of a message, and deletes every message of theirs that waits. Gives how many that was. */
export function blockSender(db: Db, actor: Actor, req: { id: number } | undefined, heldRoot: string, now: Date): { deleted: number } {
  const id = requiredId(record(req).id, 'id', 'The message')
  const { deleted, files } = db.transaction(() => {
    const message = requireHeld(db, actor, id)
    const waiting = waitingFrom(db, message)
    const sender = { channel: message.channel as MessageChannel, key: String(message.sender_key), address: String(message.sender_address) }
    const onDisk = letGoOf(db, waiting, actor.id, now)
    blockSenderOf(db, actor, sender, waiting.length, now)
    return { deleted: waiting.length, files: onDisk }
  })()
  removeHeld(heldRoot, files)
  return { deleted }
}

/** Deletes every message whose day has come, and clears away the files no message names. Gives how many of each. */
export function deleteOverdue(db: Db, heldRoot: string, now: Date): { messages: number; strayFiles: number } {
  const { due, files } = db.transaction(() => {
    const ids = db.prepare("SELECT id FROM messages WHERE state = 'held' AND delete_on <= ? ORDER BY id").pluck().all(todayInLondon(now)) as number[]
    const onDisk = letGoOf(db, ids, null, now)
    if (ids.length > 0) recordChange(db, SYSTEM_ACTOR, { action: 'messages.deleteOverdue', entity: 'message', summary: 'Deleted messages nobody had acted on', before: { messages: ids.length, files: onDisk.length } }, now)
    return { due: ids.length, files: onDisk }
  })()
  removeHeld(heldRoot, files)
  const named = db.prepare("SELECT 1 FROM message_files WHERE id = ? AND state IN ('held', 'kept')")
  return { messages: due, strayFiles: clearStray(heldRoot, (id) => named.get(id) !== undefined, now.getTime()) }
}

/** What the intake domain asks of this one about periods and about erasing an enquiry (src/main/intake/messages-keeper.ts). */
export const keepsPeriods = (heldRoot: () => string): Pick<MessagesKeeper, 'dueBy' | 'moveTo' | 'erased'> => ({
  dueBy: (db: Db, today: CivilDate, days: number) => Number(db.prepare(`SELECT count(*) FROM messages WHERE state = 'held' AND ${DELETE_ON} <= @today`).pluck().get({ today, days })),
  moveTo: (db: Db, days: number) => void db.prepare(`UPDATE messages SET delete_on = ${DELETE_ON} WHERE state = 'held'`).run({ days }),
  erased(db, enquiryId, now) {
    const ids = db.prepare('SELECT id FROM messages WHERE enquiry_id = ?').pluck().all(enquiryId) as number[]
    const files = letGoOf(db, ids, null, now)
    return () => {
      if (files.length > 0) removeHeld(heldRoot(), files)
    }
  }
})
