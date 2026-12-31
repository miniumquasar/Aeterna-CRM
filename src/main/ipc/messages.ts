/**
 * The messages domain's handlers (block 11C, 08 §6): the review list. The
 * rules are in src/main/messages/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C).
 */
import type { ChosenMessageFile } from '@shared/contracts/messages'
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../access/policy'
import { dataPaths } from '../app/paths'
import { registerPersonLinkCheck } from '../auth'
import type { Db } from '../db/connection'
import { locationState } from '../files/location'
import { filesSwitches, requireEnquiries } from '../files/switch'
import { enquiryFor } from '../intake/access'
import { giveFolder } from '../intake/folders'
import { setMessagesKeeper } from '../intake/messages-keeper'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { chosenFiles } from '../messages/chosen'
import { blockSender, deleteOverdue, dismissMessage, keepsPeriods } from '../messages/dismiss'
import { fileToClient } from '../messages/file-to-client'
import { fileToEnquiry } from '../messages/file-to-enquiry'
import type { FilingDeps } from '../messages/filing'
import { keptFiles, openMessageFile } from '../messages/kept'
import { candidatesFor } from '../messages/match'
import { addMessage, countDecidedBy, heldMessage, heldMessages } from '../messages/messages'
import { keepsForClients } from '../messages/on-convert'
import { forgetSender, listSenders } from '../messages/senders'
import { many } from '../records/comms/common'
import { commsPlatform } from '../records/comms/platform'
import type { HandlerContext } from './context'
import { placePaths } from './files-jobs'
import { record, requiredId } from './input'
import { handle } from './registry'

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireEnquiries()
  return ctx.requireActor()
}

const messageIdOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The message')

/** Where the files of held messages lie, encrypted. */
const heldRoot = (): string => dataPaths().held

/** The files people have chosen for a message they are still writing down: this app's memory alone has where they lie. */
const chosen = chosenFiles()

/** What attaching a message needs of this PC. The client folders are looked for only when a file is to go into one, and only while they are switched on. */
export const filingDeps = (db: Db): FilingDeps => ({
  heldRoot: heldRoot(),
  documentsRoot: dataPaths().documents,
  async findPlace() {
    if (!filesSwitches().clientFolders) return null
    const found = await locationState(db, { pcFolder: placePaths()?.pcFolder })
    return found.state === 'ready' ? { root: found.path, dataRoot: dataPaths().root } : null
  }
})

/** Tells open screens that the review list has changed. */
const messagesChanged = (ctx: HandlerContext): void => ctx.emit('messages.changed', { at: ctx.now().toISOString() })

/** The job that deletes messages whose day has come: ten minutes after start-up, once the erasing of enquiries has had its turn, then every day. */
export const TIDY_JOB = Object.freeze({ name: 'messages.tidy', firstRunAfterMs: 10 * 60_000, everyMs: 24 * 60 * 60_000 })

/** One run of it. Nothing is deleted while the practice's data is read-only: nobody could act on a message first. */
function tidyRun(ctx: JobContext): void {
  if (isReadOnly()) return
  const { messages, strayFiles } = deleteOverdue(ctx.db, heldRoot(), ctx.now())
  if (messages > 0) {
    ctx.log.info(`Messages nobody had acted on, whose time was up: ${messages} deleted.`)
    ctx.emit('messages.changed', { at: ctx.now().toISOString() })
  }
  if (strayFiles > 0) ctx.log.info(`Encrypted files no message has any more: ${strayFiles} removed.`)
}

export function registerMessagesHandlers(): void {
  // Whoever decided on a message is kept whichever way the switch stands: the records are there either way.
  registerPersonLinkCheck({ id: 'messages.decided', count: countDecidedBy, describe: (n) => many(n, 'message they decided on', 'messages they decided on') })

  // What becomes of messages with their enquiry and with the period, for the intake domain, while there can be any.
  const { enquiries } = filesSwitches()
  setMessagesKeeper(enquiries ? { ...keepsPeriods(heldRoot), ...keepsForClients(() => ({ heldRoot: heldRoot(), documentsRoot: dataPaths().documents })) } : null)
  if (enquiries) registerJob(intervalJob(TIDY_JOB.name, TIDY_JOB, tidyRun))

  handle('messages.held', (req, ctx) => heldMessages(ctx.db, caller(ctx), req))
  handle('messages.get', (req, ctx) => heldMessage(ctx.db, caller(ctx), messageIdOf(req)))
  handle('messages.candidates', (req, ctx) => candidatesFor(ctx.db, caller(ctx), messageIdOf(req)))

  handle('messages.chooseFiles', async (_req, ctx): Promise<ChosenMessageFile[] | null> => {
    requireRole(caller(ctx), 'manager', 'add a message to the review list')
    const paths = await commsPlatform().chooseDocuments('Add files to this message')
    return paths === null ? null : paths.map((path) => chosen.remember(path, Date.now()))
  })
  handle('messages.add', async (req, ctx) => {
    const actor = caller(ctx)
    const files = chosen.pathsOf(record(req).files, Date.now())
    const added = await addMessage(ctx.db, actor, req, files, { heldRoot: heldRoot(), dataRoot: dataPaths().root }, ctx.now())
    chosen.forget(record(req).files)
    messagesChanged(ctx)
    return added
  })

  handle('messages.openFile', (req, ctx) => openMessageFile(ctx.db, caller(ctx), requiredId(record(req).id, 'id', 'The file'), { heldRoot: heldRoot(), platform: commsPlatform() }))
  handle('messages.kept', (req, ctx) => keptFiles(ctx.db, caller(ctx), requiredId(record(req).enquiryId, 'enquiryId', 'The enquiry')))

  handle('messages.fileToClient', async (req, ctx) => {
    const filed = await fileToClient(ctx.db, caller(ctx), req, filingDeps(ctx.db), ctx.now())
    messagesChanged(ctx)
    ctx.emit('files.changed', { clientIds: [filed.clientId], at: ctx.now().toISOString() })
    return filed
  })
  handle('messages.fileToEnquiry', async (req, ctx) => {
    const actor = caller(ctx)
    const filed = await fileToEnquiry(ctx.db, actor, req, filingDeps(ctx.db), ctx.now())
    // A new enquiry has its folder's record at once, as one that is typed in has.
    if (filesSwitches().clientFolders) giveFolder(ctx.db, enquiryFor(ctx.db, actor, filed.enquiryId), actor, ctx.now())
    messagesChanged(ctx)
    ctx.emit('enquiries.changed', { enquiryId: filed.enquiryId, at: ctx.now().toISOString() })
    ctx.emit('files.changed', { clientIds: [], enquiries: true, at: ctx.now().toISOString() })
    return filed
  })

  handle('messages.dismiss', (req, ctx) => {
    dismissMessage(ctx.db, caller(ctx), req, heldRoot(), ctx.now())
    messagesChanged(ctx)
  })
  handle('messages.block', (req, ctx) => {
    const blocked = blockSender(ctx.db, caller(ctx), req, heldRoot(), ctx.now())
    messagesChanged(ctx)
    return blocked
  })

  handle('messages.senders', (_req, ctx) => listSenders(ctx.db, caller(ctx)))
  handle('messages.forgetSender', (req, ctx) => {
    forgetSender(ctx.db, caller(ctx), req, ctx.now())
    messagesChanged(ctx)
  })
}
