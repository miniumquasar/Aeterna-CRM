/**
 * The intake domain's handlers (block 11C, 08 §6): enquiries, from the first
 * note of one until it is a client or is erased. The rules are in
 * src/main/intake/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C).
 */
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../access/policy'
import { registerPersonLinkCheck, requireRecentReauth } from '../auth'
import type { Db } from '../db/connection'
import { setEnquiryKeeper } from '../files/enquiry-folders'
import type { HandOverDeps } from '../files/hand-over'
import { locationState } from '../files/location'
import { filesSwitches, requireEnquiries } from '../files/switch'
import { countEntriesBy, countOwnedBy, enquiryFor } from '../intake/access'
import { convertEnquiry } from '../intake/convert'
import { findDuplicates } from '../intake/duplicates'
import { getEnquiry, saveEnquiry } from '../intake/enquiries'
import { eraseEnquiry, eraseLostEnquiries } from '../intake/erase'
import { enquiryFolderKeeper, giveFolder } from '../intake/folders'
import { listEnquiries } from '../intake/list'
import { readIntakePeriods, saveIntakePeriods } from '../intake/settings'
import { setEnquiryStatus } from '../intake/status'
import { enquiryTimeline, logEntry, removeEntry } from '../intake/timeline'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { many } from '../records/comms/common'
import type { HandlerContext } from './context'
import { placePaths } from './files-jobs'
import { record, requiredId } from './input'
import { handle } from './registry'

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireEnquiries()
  return ctx.requireActor()
}

const enquiryIdOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The enquiry')

/** Tells open screens that something about this enquiry has changed, or about many (null). */
const enquiryChanged = (ctx: HandlerContext, enquiryId: number | null): void => ctx.emit('enquiries.changed', { enquiryId, at: ctx.now().toISOString() })

/** Where the client folders are on this PC, or null while they can't be used from it. */
async function clientFolders(db: Db): Promise<HandOverDeps | null> {
  const found = await locationState(db, { pcFolder: placePaths()?.pcFolder })
  return found.state === 'ready' ? { root: found.path } : null
}

/** The job that erases lost enquiries whose day has come: five minutes after start-up, then every day. */
export const ERASE_JOB = Object.freeze({ name: 'intake.erase', firstRunAfterMs: 5 * 60_000, everyMs: 24 * 60 * 60_000 })

/** One run of it. Nothing is erased while the practice's data is read-only: nobody could open a lost enquiry again first. */
async function eraseRun(ctx: JobContext): Promise<void> {
  if (isReadOnly()) return
  const { erased, waiting } = await eraseLostEnquiries(ctx.db, () => clientFolders(ctx.db), ctx.now())
  if (erased > 0) {
    ctx.log.info(`Lost enquiries whose time was up: ${erased} erased.`)
    const at = ctx.now().toISOString()
    ctx.emit('enquiries.changed', { enquiryId: null, at })
    ctx.emit('files.changed', { clientIds: [], enquiries: true, at })
  }
  if (waiting > 0) ctx.log.warn(`Lost enquiries whose time is up: ${waiting} left, because the folder can’t be reached or a file in it is open. They are tried again at the next run.`)
}

export function registerIntakeHandlers(): void {
  // Whoever has enquiries, or wrote on one, is kept whichever way the switch stands: the records are there either way.
  registerPersonLinkCheck({ id: 'intake.owner', count: countOwnedBy, describe: (n) => many(n, 'enquiry of theirs', 'enquiries of theirs') })
  registerPersonLinkCheck({ id: 'intake.entries', count: countEntriesBy, describe: (n) => many(n, 'entry they made on an enquiry', 'entries they made on enquiries') })

  // Which folder is which enquiry's, for the files domain, while both switches are on.
  const withFolders = filesSwitches().enquiries && filesSwitches().clientFolders
  setEnquiryKeeper(withFolders ? enquiryFolderKeeper : null)
  if (filesSwitches().enquiries) registerJob(intervalJob(ERASE_JOB.name, ERASE_JOB, eraseRun))

  handle('enquiries.list', (req, ctx) => listEnquiries(ctx.db, caller(ctx), req))
  handle('enquiries.get', (req, ctx) => getEnquiry(ctx.db, caller(ctx), enquiryIdOf(req)))
  handle('enquiries.duplicates', (req, ctx) => findDuplicates(ctx.db, caller(ctx), req))
  handle('enquiries.timeline', (req, ctx) => enquiryTimeline(ctx.db, caller(ctx), enquiryIdOf(req)))

  handle('enquiries.save', (req, ctx) => {
    const actor = caller(ctx)
    // An enquiry and its folder's record are made together or not at all; the folder itself is made when the place can be reached.
    const saved = ctx.db.transaction(() => {
      const enquiry = saveEnquiry(ctx.db, actor, req, ctx.now())
      if (withFolders) giveFolder(ctx.db, enquiryFor(ctx.db, actor, enquiry.id), actor, ctx.now())
      return enquiry
    })()
    enquiryChanged(ctx, saved.id)
    return saved
  })
  handle('enquiries.setStatus', (req, ctx) => {
    const moved = setEnquiryStatus(ctx.db, caller(ctx), req, ctx.now())
    enquiryChanged(ctx, moved.id)
    return moved
  })
  handle('enquiries.logEntry', (req, ctx) => {
    const entry = logEntry(ctx.db, caller(ctx), req, ctx.now())
    // The request was read by logEntry(), so the enquiry it names is one.
    enquiryChanged(ctx, req.enquiryId)
    return entry
  })
  handle('enquiries.removeEntry', (req, ctx) => {
    enquiryChanged(ctx, removeEntry(ctx.db, caller(ctx), req, ctx.now()))
  })
  handle('enquiries.convert', async (req, ctx) => {
    const converted = await convertEnquiry(ctx.db, caller(ctx), req, () => clientFolders(ctx.db), ctx.now())
    enquiryChanged(ctx, converted.enquiry.id)
    if (withFolders) ctx.emit('files.changed', { clientIds: [converted.client.id], enquiries: true, at: ctx.now().toISOString() })
    return converted
  })

  handle('enquiries.erase', async (req, ctx) => {
    const actor = caller(ctx)
    requireRole(actor, 'partner', 'erase an enquiry')
    requireRecentReauth(ctx, 'erase an enquiry')
    enquiryChanged(ctx, await eraseEnquiry(ctx.db, actor, req, () => clientFolders(ctx.db), ctx.now()))
    if (withFolders) ctx.emit('files.changed', { clientIds: [], enquiries: true, at: ctx.now().toISOString() })
  })

  handle('intake.settings', (_req, ctx) => readIntakePeriods(ctx.db, caller(ctx)))
  handle('intake.saveSettings', (req, ctx) => {
    const answer = saveIntakePeriods(ctx.db, caller(ctx), req, ctx.now())
    // The days lost enquiries are erased may have moved with the period.
    if ('saved' in answer) enquiryChanged(ctx, null)
    return answer
  })
}
