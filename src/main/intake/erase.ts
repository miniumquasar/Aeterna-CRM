/**
 * Erasing a lost enquiry (block 11C, 08 §6; docs/04_TRD.md §9.20). Owned by
 * the intake domain.
 *
 * What the practice knows of someone who didn't become a client is kept for
 * the period in force (settings.ts) and then erased: the enquiry, its
 * timeline, the messages attached to it, and its folder with every file in
 * it. A partner can erase one sooner, when somebody asks for it. Only a lost
 * one is ever erased, and only by this file.
 *
 * The folder goes first (files/hand-over.ts), and the records after it: a
 * folder whose record had gone would never be erased. So while the client
 * folders can't be reached, or a file in the folder is open, nothing of that
 * enquiry is erased, and it is tried again the next day. Its messages, and
 * the files kept encrypted with it, are the messages domain's to let go of
 * (messages-keeper.ts), in the same change.
 *
 * One entry in the audit log says that a lost enquiry was erased, the day it
 * was lost and how much went with it, and nothing of whose it was. A backup
 * made before still holds it, until that backup is tidied away.
 */
import { todayInLondon } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR, type SystemActor } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { eraseFolder, type Erased, type HandOverDeps } from '../files/hand-over'
import { conflict } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { enquiryFor } from './access'
import { messagesKeeper } from './messages-keeper'

type Lost = Pick<EnquiriesRow, 'id' | 'folder_id' | 'lost_on'>

/** The enquiries being erased at this moment. One of them isn't opened again (status.ts) or erased a second time: its folder would go and it would stay. */
const going = new Set<number>()
export const BEING_ERASED = 'This enquiry is being erased just now.'
export const isBeingErased = (id: number): boolean => going.has(id)

/** Erases one unless it isn't lost any more by the time its folder can be reached: finding that takes a while, and so do the ones before it. */
async function eraseWhileLost(db: Db, who: Actor | SystemActor, enquiry: Lost, findPlace: () => Promise<HandOverDeps | null>, now: Date): ReturnType<typeof erase> {
  const place = enquiry.folder_id === null ? null : await findPlace()
  if (going.has(enquiry.id) || db.prepare("SELECT 1 FROM enquiries WHERE id = ? AND status = 'lost'").get(enquiry.id) === undefined) return { erased: false, reason: 'opened' }
  going.add(enquiry.id)
  try {
    return await erase(db, who, enquiry, () => Promise.resolve(place), now)
  } finally {
    going.delete(enquiry.id)
  }
}

/** Erases one lost enquiry, whole, or says why it is still there: `opened` when somebody opened it again meanwhile. */
async function erase(db: Db, who: Actor | SystemActor, enquiry: Lost, place: () => Promise<HandOverDeps | null>, now: Date): Promise<Erased | { erased: false; reason: 'opened' }> {
  const folder: Erased = enquiry.folder_id === null ? { erased: true, files: 0 } : await eraseFolder(db, enquiry.folder_id, await place())
  if (!folder.erased) return folder
  const { outcome, removeFiles } = db.transaction((): { outcome: Erased | { erased: false; reason: 'opened' }; removeFiles?: () => void } => {
    const entries = Number(db.prepare('SELECT count(*) FROM enquiry_entries WHERE enquiry_id = ?').pluck().get(enquiry.id))
    if (db.prepare("SELECT 1 FROM enquiries WHERE id = ? AND status = 'lost'").get(enquiry.id) === undefined) return { outcome: { erased: false, reason: 'opened' } }
    // Its messages first, so that nothing is left of them but what keeps a mailbox from bringing them back.
    const removeFiles = messagesKeeper()?.erased(db, enquiry.id, now)
    db.prepare('DELETE FROM enquiries WHERE id = ?').run(enquiry.id)
    recordChange(db, who, { action: 'enquiries.erase', entity: 'enquiry', entityId: enquiry.id, summary: 'Erased a lost enquiry', before: { lostOn: enquiry.lost_on, entries, files: folder.files } }, now)
    return { outcome: folder, removeFiles }
  })()
  removeFiles?.()
  return outcome
}

/** Erases every lost enquiry whose day has come. Gives how many went, and how many wait for their folder to be reached or let go. */
export async function eraseLostEnquiries(db: Db, findPlace: () => Promise<HandOverDeps | null>, now: Date): Promise<{ erased: number; waiting: number }> {
  const due = db.prepare("SELECT id, folder_id, lost_on FROM enquiries WHERE status = 'lost' AND erase_on <= ? ORDER BY erase_on, id").all(todayInLondon(now)) as Lost[]
  // The place is looked for once, and only when a folder has to go.
  let place: Promise<HandOverDeps | null> | null = null
  const once = (): Promise<HandOverDeps | null> => (place ??= findPlace())
  const told = { erased: 0, waiting: 0 }
  for (const enquiry of due) {
    const outcome = await eraseWhileLost(db, SYSTEM_ACTOR, enquiry, once, now)
    if (outcome.erased) told.erased++
    else if (outcome.reason !== 'opened') told.waiting++
  }
  return told
}

/** Why a lost enquiry a partner asked to erase is still there. */
const STILL_THERE = {
  not_reached: 'The client folders can’t be reached just now, so the enquiry’s folder can’t be erased and the enquiry is still here. Check the drive or the network, then try again.',
  in_use: 'A file in the enquiry’s folder is open in another program, so the enquiry is still here. Close it, then try again.',
  opened: 'Somebody has just opened this enquiry again, so it wasn’t erased.'
} as const

/** Erases a lost enquiry now, for a partner, and gives its id. */
export async function eraseEnquiry(db: Db, actor: Actor, req: { id: number } | undefined, findPlace: () => Promise<HandOverDeps | null>, now: Date): Promise<number> {
  requireRole(actor, 'partner', 'erase an enquiry')
  const enquiry = enquiryFor(db, actor, requiredId(record(req).id, 'id', 'The enquiry'))
  if (enquiry.status === 'won') throw conflict('This enquiry is a client now, so it is kept with the client.')
  if (enquiry.status !== 'lost') throw conflict('Only a lost enquiry can be erased. Mark it as lost first.')
  if (isBeingErased(enquiry.id)) throw conflict(BEING_ERASED)
  const outcome = await eraseWhileLost(db, actor, enquiry, findPlace, now)
  if (!outcome.erased) throw conflict(STILL_THERE[outcome.reason])
  return enquiry.id
}
