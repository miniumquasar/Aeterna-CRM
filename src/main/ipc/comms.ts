/**
 * IPC handlers for the comms domain: conversations and their follow-ups,
 * email (the mail app by default; SMTP, Microsoft 365 and Resend once set
 * up), WhatsApp, templates with merge fields and Suggest one, and stored
 * documents. The rules live in src/main/records/comms/ and src/main/email/;
 * every handler names the person signed in, and every write is audited
 * there in the same transaction.
 *
 * Registering also: tells auth which records name a person (items they
 * logged, follow-ups they closed, documents they added), so that person
 * can't be removed while they do; tells clients that documents are records
 * the practice must keep (a client with documents can't be deleted); starts
 * the reminder that raises a notification for each follow-up due; and, once
 * after start, adds any built-in template a newer version brought and brings
 * documents left by an earlier build into the documents folder. That start-up
 * step holds the database (07 §53.11) from its first read to its last write,
 * or its failure, so a close never cuts it in half.
 */
import { dataPaths, findLegacyData, type DataPaths } from '../app/paths'
import { documentKeys } from '../backup/crypto'
import { backupEnvironment } from '../backup/environment'
import { registerPersonLinkCheck } from '../auth'
import { heldWhile } from '../db/gate'
import { emailSettings, emailStatus, microsoftSignIn, microsoftSignOut, saveEmailSettings, sendEmail, sendTestEmail, type EmailDeps } from '../email/service'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { registerClientDeleteCheck } from '../records/clients'
import { clientTimeline, commsSummary, completeFollowUp, countByAuthor, countFollowUpsDoneBy, deleteCommunication, followUpNotices, getCommunication, listConversations, logCommunication, setFollowUp, updateCommunication } from '../records/comms/communications'
import { bringDocumentsIn } from '../records/comms/documents-folder'
import { addDocuments, countDocuments, countDocumentsBy, deleteDocument, listDocuments, openClientFolder, openDocument, showDocumentInFolder, updateDocument, type DocumentDeps } from '../records/comms/documents'
import { discardEditedCopy, dragStoredDocument, editedCopies, fileEditedCopy, iconFor, openToEdit, pasteFromClipboard, removeStaleEditedCopies } from '../records/comms/mac-documents'
import { commsPlatform } from '../records/comms/platform'
import { chooseInboxFolder, fileFromInbox, listInbox, scanInboxState } from '../records/comms/scan-inbox'
import { deleteTemplate, ensureDefaultTemplates, getTemplate, listTemplates, mergeTemplate, resetTemplate, saveTemplate, suggestTemplates } from '../records/comms/templates'
import { openWhatsApp } from '../records/comms/whatsapp'
import { invalid } from './errors'
import { record, requiredId } from './input'
import { handle } from './registry'

const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const idOf = (req: unknown, label: string): number => requiredId(record(req).id, 'id', label)
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** The reminder: follow-ups falling due are looked for 90 seconds after start, then every twelve hours. */
export const FOLLOW_UP_CHECK = { name: 'comms.followUps', firstRunAfterMs: 90_000, everyMs: 12 * 60 * 60_000 } as const

/** The start-up step runs once, 5 seconds after start, and holds the database under the job's name (07 §53.11). */
export const STARTUP_STEP = { name: 'comms.startup', runAfterMs: 5_000 } as const

/**
 * The start-up step: adds any built-in template a newer version brought, then
 * brings documents left by an earlier build into the documents folder. Both
 * are safe to repeat (07 §53.9). A failure is logged and ends the step; it is
 * tried again at the next start. On a Mac it then removes the copies opened
 * to edit that are more than a day old (P9.73w); elsewhere nothing more.
 */
async function startupStep(ctx: JobContext): Promise<void> {
  let p: DataPaths
  try {
    const added = ensureDefaultTemplates(ctx.db, ctx.now())
    if (added) ctx.log.info(`Built-in templates added: ${added}.`)
    p = dataPaths()
  } catch (err) {
    ctx.log.error('The comms start-up check failed.', err)
    return
  }
  try {
    const { app } = await import('electron')
    // Documents brought in are stored encrypted under the database key; without it none is copied in plain.
    const env = backupEnvironment(ctx.db)
    const r = await bringDocumentsIn(ctx.db, p.documents, findLegacyData(app.getPath('appData'), p.root), env.ok ? documentKeys(env.env.key) : null, ctx.now())
    if (r.copied || r.missing || r.failed.length) ctx.log.info(`Documents: ${r.present} in place, ${r.copied} brought in from an earlier folder, ${r.missing} missing, ${r.failed.length} left out.`)
    for (const f of r.failed) ctx.log.warn(`The document “${f.fileName}” (${f.id}) wasn’t brought in from an earlier folder: ${f.reason}. It is tried again at the next start.`)
  } catch (err) {
    ctx.log.warn('Documents from an earlier build couldn’t be looked for.', err)
  }
  if (process.platform !== 'darwin') return
  try {
    const removed = removeStaleEditedCopies(p.root)
    if (removed) ctx.log.info(`Copies opened to edit more than a day ago removed: ${removed}.`)
  } catch (err) {
    ctx.log.warn('Copies opened to edit couldn’t be looked for.', err)
  }
}

/** At most this many kinds of file in one documents.fileIcons call. */
export const MAX_ICON_KINDS = 50

/**
 * documents.fileIcons (P9.73h): the Mac's icon for each kind of file asked
 * for, keyed by its extension in lower case without the dot. iconFor refuses
 * anywhere but on a Mac before it looks at what it is given, and the first
 * extension (undefined for an empty list, which a Mac refuses as invalid) is
 * asked for before anything else, so off a Mac every request answers
 * unavailable before anything is read.
 */
async function fileIcons(req: unknown): Promise<Record<string, string>> {
  const asked = req !== null && typeof req === 'object' ? (req as { exts?: unknown }).exts : undefined
  const exts: unknown[] = Array.isArray(asked) ? asked : []
  await iconFor(exts[0])
  if (exts.length > MAX_ICON_KINDS) throw invalid(`Ask for at most ${MAX_ICON_KINDS} kinds of file at a time.`, 'exts')
  const icons: Record<string, string> = {}
  for (const ext of exts) {
    const url = await iconFor(ext)
    icons[String(ext).trim().replace(/^\./, '').toLowerCase()] = url
  }
  return icons
}

const emailDeps = (): EmailDeps => ({ platform: commsPlatform() })
const documentDeps = (): DocumentDeps => {
  const p = dataPaths()
  return { documentsRoot: p.documents, dataRoot: p.root, platform: commsPlatform() }
}

export function registerCommsHandlers(): void {
  registerPersonLinkCheck({
    id: 'comms.author',
    count: countByAuthor,
    describe: (n) => many(n, 'conversation item they logged or sent', 'conversation items they logged or sent')
  })
  registerPersonLinkCheck({
    id: 'comms.followedUp',
    count: countFollowUpsDoneBy,
    describe: (n) => many(n, 'follow-up they closed', 'follow-ups they closed')
  })
  registerPersonLinkCheck({
    id: 'comms.documents',
    count: countDocumentsBy,
    describe: (n) => many(n, 'document they stored', 'documents they stored')
  })
  registerClientDeleteCheck({
    id: 'comms.documents',
    count: countDocuments,
    describe: (n) => many(n, 'document', 'documents'),
    tables: ['documents']
  })
  registerJob(
    intervalJob(FOLLOW_UP_CHECK.name, FOLLOW_UP_CHECK, (ctx) => {
      const n = followUpNotices(ctx.db, ctx.now())
      if (n) ctx.log.info(`Follow-ups falling due: ${n} noted.`)
    })
  )
  registerJob({
    name: STARTUP_STEP.name,
    start(ctx) {
      // One hold from the step's first read to its last write or its failure; a stop before it runs cancels it.
      const timer = setTimeout(() => void heldWhile(STARTUP_STEP.name, () => startupStep(ctx)), STARTUP_STEP.runAfterMs)
      timer.unref?.()
      return () => clearTimeout(timer)
    }
  })

  // ── Conversations ─────────────────────────────────────────────────────────
  handle('comms.conversations', (req, ctx) => listConversations(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('comms.timeline', (req, ctx) => clientTimeline(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
  handle('comms.get', (req, ctx) => getCommunication(ctx.db, ctx.requireActor(), idOf(req, 'The item'), ctx.now()))
  handle('comms.summary', (_req, ctx) => commsSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('comms.log', (req, ctx) => logCommunication(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('comms.update', (req, ctx) => updateCommunication(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('comms.setFollowUp', (req, ctx) => setFollowUp(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('comms.completeFollowUp', (req, ctx) => completeFollowUp(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('comms.delete', (req, ctx) => deleteCommunication(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Email and WhatsApp ────────────────────────────────────────────────────
  handle('email.status', (_req, ctx) => emailStatus(ctx.db, ctx.requireActor()))
  handle('email.send', (req, ctx) => sendEmail(ctx.db, ctx.requireActor(), req, emailDeps(), ctx.now()))
  handle('email.settings', (_req, ctx) => emailSettings(ctx.db, ctx.requireActor()))
  handle('email.saveSettings', (req, ctx) => saveEmailSettings(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('email.sendTest', (req, ctx) => sendTestEmail(ctx.db, ctx.requireActor(), req, emailDeps(), ctx.now()))
  handle('email.microsoftSignIn', (_req, ctx) => microsoftSignIn(ctx.db, ctx.requireActor(), emailDeps(), ctx.now()))
  handle('email.microsoftSignOut', (_req, ctx) => microsoftSignOut(ctx.db, ctx.requireActor(), ctx.now()))
  handle('whatsapp.open', (req, ctx) => openWhatsApp(ctx.db, ctx.requireActor(), req, commsPlatform(), ctx.now()))

  // ── Templates ─────────────────────────────────────────────────────────────
  handle('templates.list', (_req, ctx) => {
    ctx.requireActor()
    return listTemplates(ctx.db)
  })
  handle('templates.get', (req, ctx) => {
    ctx.requireActor()
    return getTemplate(ctx.db, req)
  })
  handle('templates.save', (req, ctx) => saveTemplate(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('templates.delete', (req, ctx) => deleteTemplate(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('templates.reset', (req, ctx) => resetTemplate(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('templates.merge', (req, ctx) => mergeTemplate(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('templates.suggest', (req, ctx) => suggestTemplates(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))

  // ── Documents ─────────────────────────────────────────────────────────────
  handle('documents.list', (req, ctx) => listDocuments(ctx.db, ctx.requireActor(), clientIdOf(req), documentDeps()))
  handle('documents.add', (req, ctx) => addDocuments(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  handle('documents.open', (req, ctx) => openDocument(ctx.db, ctx.requireActor(), req, documentDeps()))
  handle('documents.showInFolder', (req, ctx) => showDocumentInFolder(ctx.db, ctx.requireActor(), req, documentDeps()))
  handle('documents.openFolder', (req, ctx) => openClientFolder(ctx.db, ctx.requireActor(), req, documentDeps()))
  handle('documents.update', (req, ctx) => updateDocument(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  handle('documents.delete', (req, ctx) => deleteDocument(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  // A Mac only (P9.73d): refused as unavailable anywhere else, before the document is looked up.
  handle('documents.startDrag', (req, ctx) => dragStoredDocument(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.senderId))
  // A Mac only (P9.73e): the clipboard is read in main, once the person may work on the client.
  handle('documents.pasteFromClipboard', (req, ctx) => pasteFromClipboard(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  // A Mac only (P9.73e): a copy's day is wall-clock time on this Mac, so openToEdit keeps its own clock (Date.now()).
  handle('documents.openToEdit', (req, ctx) => openToEdit(ctx.db, ctx.requireActor(), req, documentDeps()))
  // A Mac only (P9.73f): the copies opened to edit, filed back as a new document through documents.add's route, or thrown away.
  handle('documents.editedCopies', (req, ctx) => editedCopies(ctx.db, ctx.requireActor(), req, documentDeps()))
  handle('documents.fileEditedCopy', (req, ctx) => fileEditedCopy(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  handle('documents.discardEditedCopy', (req, ctx) => discardEditedCopy(ctx.db, ctx.requireActor(), req, documentDeps()))

  // ── A Mac's scan inbox (P9.73g) ───────────────────────────────────────────
  // The scan is named by its file name and looked for only in this Mac's scan inbox folder, once the person may work on the client.
  handle('scanInbox.file', (req, ctx) => fileFromInbox(ctx.db, ctx.requireActor(), req, documentDeps(), ctx.now()))
  // No client data (P9.73h): every role that may add documents. The scans' ages are wall-clock time on this Mac.
  handle('scanInbox.get', (_req, ctx) => {
    ctx.requireActor()
    return scanInboxState(ctx.db)
  })
  handle('scanInbox.list', (_req, ctx) => {
    ctx.requireActor()
    return listInbox(ctx.db)
  })
  handle('scanInbox.chooseFolder', (_req, ctx) => chooseInboxFolder(ctx.db, ctx.requireActor(), ctx.now()))
  // No client data (P9.73h): icons by extension only, so no document is read.
  handle('documents.fileIcons', (req, ctx) => {
    ctx.requireActor()
    return fileIcons(req)
  })
}
