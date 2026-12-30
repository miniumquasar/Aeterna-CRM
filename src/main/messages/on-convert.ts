/**
 * What becomes of an enquiry's messages, and of the files kept encrypted with
 * it, when it is made a client (block 11C, 08 §6). Owned by the messages
 * domain, and called by the intake domain through its keeper
 * (src/main/intake/messages-keeper.ts).
 *
 * Each kept file is copied into the client's encrypted store before the
 * conversion's change and recorded inside it, a sealed file under the category
 * a person chose when they attached the message. The one it was copied from
 * goes once the change is made. A file that can't be read, because somebody
 * changed or removed it outside the app, doesn't hold the client up: it is
 * left where it is, and the person is told.
 */
import type { DocumentCategory } from '@shared/domain/comms'
import type { MessageFilesRow } from '../db/schema.generated'
import { recordSealedCopy } from '../files/add'
import type { MessagesKeeper } from '../intake/messages-keeper'
import { UserFacingError } from '../ipc/errors'
import type { StoredCopy } from '../records/comms/documents'
import { copyIntoStore, sourceOf, type FilingDeps } from './filing'
import { removeHeld } from './held-files'

type KeptFile = MessageFilesRow & { channel: string }

export const keepsForClients = (deps: () => Pick<FilingDeps, 'heldRoot' | 'documentsRoot'>): Pick<MessagesKeeper, 'converting'> => ({
  async converting(db, actor, enquiryId, clientCode) {
    const kept = db.prepare("SELECT f.*, m.channel FROM message_files f JOIN messages m ON m.id = f.message_id WHERE m.enquiry_id = ? AND f.state = 'kept' ORDER BY f.id").all(enquiryId) as KeptFile[]
    const copies: Array<{ file: KeptFile; copy: StoredCopy }> = []
    const discard = (): void => {
      for (const { copy } of copies) copy.discard()
    }
    const notes: string[] = []
    for (const file of kept) {
      try {
        copies.push({ file, copy: await copyIntoStore(db, actor, clientCode, file, deps()) })
      } catch (err) {
        if (!(err instanceof UserFacingError) || err.code === 'unavailable') {
          discard()
          throw err
        }
        notes.push(`“${file.file_name}” was kept with the enquiry and can’t be read, so it isn’t among the client’s files.`)
      }
    }
    return {
      notes,
      discard,
      give(clientId, now) {
        const at = now.toISOString()
        const filed = db.prepare("UPDATE message_files SET state = 'filed', category = NULL, client_file_id = ?, updated_at = ? WHERE id = ?")
        for (const { file, copy } of copies) filed.run(recordSealedCopy(db, actor, { clientId, category: file.category as DocumentCategory }, copy, sourceOf(file), now), at, file.id)
        db.prepare('UPDATE messages SET client_id = ?, enquiry_id = NULL, updated_at = ? WHERE enquiry_id = ?').run(clientId, at, enquiryId)
        return copies.length
      },
      done: () => {
        if (copies.length > 0) removeHeld(deps().heldRoot, copies.map(({ file }) => file.id))
      }
    }
  }
})
