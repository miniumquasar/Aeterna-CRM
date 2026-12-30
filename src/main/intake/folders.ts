/**
 * Which folder is which enquiry's (block 11C, 08 §5.1, §6). Owned by the
 * intake domain.
 *
 * The files domain keeps the folders (src/main/files/enquiry-folders.ts) and
 * is below this one, so it is told here, through the keeper it asks for:
 * whose an enquiry's folder is, whether something may be added to it, and
 * which open enquiries have no folder's record yet (those added while client
 * folders were switched off).
 *
 * With client folders switched off an enquiry has no folder, and everything
 * else about it works.
 */
import { OPEN_ENQUIRY_STATUSES } from '@shared/domain/intake'
import type { Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR, type SystemActor } from '../access/audit'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { ensureEnquiryFolder, type EnquiryKeeper } from '../files/enquiry-folders'
import { notFound } from '../ipc/errors'
import { enquiryFor } from './access'
import { requireOpen } from './enquiries'

/** The record of this enquiry's folder, made now if it has none. Runs in the caller's transaction where there is one. */
export function giveFolder(db: Db, enquiry: Pick<EnquiriesRow, 'id' | 'name' | 'folder_id'>, who: Actor | SystemActor, now: Date): number {
  if (enquiry.folder_id !== null) return enquiry.folder_id
  return db.transaction(() => {
    const folder = ensureEnquiryFolder(db, enquiry.name, who, now)
    // Not a change to the enquiry a person made, so when it was last changed stays as it was.
    db.prepare('UPDATE enquiries SET folder_id = ? WHERE id = ?').run(folder.id, enquiry.id)
    return folder.id
  })()
}

export const enquiryFolderKeeper: EnquiryKeeper = {
  folderOf(db, actor, enquiryId, to, now) {
    const enquiry = enquiryFor(db, actor, enquiryId)
    if (to === 'add') requireOpen(enquiry)
    if (enquiry.status === 'won') return null
    return to === 'read' ? enquiry.folder_id : giveFolder(db, enquiry, actor, now)
  },
  enquiryOf(db, actor, folderId) {
    const id = db.prepare('SELECT id FROM enquiries WHERE folder_id = ?').pluck().get(folderId) as number | undefined
    if (id === undefined) throw notFound('That enquiry no longer exists.')
    return enquiryFor(db, actor, id).id
  },
  ensureFolders(db, now) {
    const open = OPEN_ENQUIRY_STATUSES.map((status) => `'${status}'`).join(', ')
    const without = db.prepare(`SELECT id, name, folder_id FROM enquiries WHERE folder_id IS NULL AND status IN (${open}) ORDER BY id`).all() as Array<Pick<EnquiriesRow, 'id' | 'name' | 'folder_id'>>
    for (const enquiry of without) giveFolder(db, enquiry, SYSTEM_ACTOR, now)
  }
}
