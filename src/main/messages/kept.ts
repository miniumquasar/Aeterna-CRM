/**
 * The files kept encrypted with an enquiry (block 11C, 08 §6), and opening a
 * message's file. Owned by the messages domain.
 *
 * A file of a message that still waits is for whoever reads the review list.
 * One kept with an enquiry is for whoever may work on that enquiry, a member
 * of staff who owns it included, and is listed beside what is in its folder.
 * Neither is ever anybody else's to open, and neither says where it lies.
 */
import type { KeptFile } from '@shared/contracts/messages'
import type { DocumentCategory } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { MessageFilesRow, MessagesRow } from '../db/schema.generated'
import { enquiryFor } from '../intake/access'
import { notFound } from '../ipc/errors'
import type { CommsPlatform } from '../records/comms/platform'
import { opensDirectly } from '../records/comms/documents'
import { openHeldFile } from './held-files'
import { requireHeld } from './messages'

/** The files kept with an enquiry, in the order they came. */
export function keptFiles(db: Db, actor: Actor, enquiryId: number): KeptFile[] {
  enquiryFor(db, actor, enquiryId)
  const rows = db
    .prepare("SELECT f.*, m.sent_at FROM message_files f JOIN messages m ON m.id = f.message_id WHERE m.enquiry_id = ? AND f.state = 'kept' ORDER BY f.id")
    .all(enquiryId) as Array<MessageFilesRow & Pick<MessagesRow, 'sent_at'>>
  return rows.map((row) => ({ id: row.id, fileName: row.file_name, sizeBytes: row.size_bytes, category: row.category as DocumentCategory, sentAt: String(row.sent_at), opens: opensDirectly(row.file_name) }))
}

const GONE = 'That file is no longer kept with its message.'

/** Opens a read-only copy of a file that waits with its message or is kept with an enquiry. */
export async function openMessageFile(db: Db, actor: Actor, fileId: number, deps: { heldRoot: string; platform: Pick<CommsPlatform, 'openPath'> }): Promise<void> {
  const file = db.prepare('SELECT f.*, m.enquiry_id FROM message_files f JOIN messages m ON m.id = f.message_id WHERE f.id = ?').get(fileId) as (MessageFilesRow & Pick<MessagesRow, 'enquiry_id'>) | undefined
  if (!file) throw notFound(GONE)
  if (file.enquiry_id !== null) enquiryFor(db, actor, file.enquiry_id)
  else requireHeld(db, actor, file.message_id)
  if (file.state !== 'held' && file.state !== 'kept' && file.state !== 'refused') throw notFound(GONE)
  await openHeldFile(db, file, deps)
}
