/**
 * IPC handlers for the files domain: the place the practice's client folders
 * are kept, each client's folder and its files, and the tags on them (block
 * 11B, docs/08_Client_Files_Messages_Onboarding.md §5). The rules live in
 * src/main/files/.
 *
 * Every handler but `fileLocation.get` starts with requireClientFolders(),
 * so while the `clientFolders` switch is off the domain answers
 * `unavailable` and looks at nothing; `fileLocation.get` says `off` in its
 * answer instead, so a screen can say so in words. The domain's jobs
 * (files-jobs.ts) and listeners are registered only with the switch on. Its kept-record checks
 * are registered either way: they only count rows, and a client or a person
 * that files point at is refused in words in every copy (P11.19). The
 * handlers arrive task by task (docs/06_Plan.md, block 11B).
 *
 * A folder is never taken from a screen (docs/04_TRD.md §5.8): the place is
 * chosen in the dialog the main process shows, and a request that carries a
 * path is refused before the dialog is asked. Where the person must confirm
 * a folder first, the screen is given a token for it, never the folder: the
 * main process keeps the folder it showed, for that person and that step,
 * and takes the token once. A path is told only to a manager or a partner,
 * and never written to the database, the audit log or the app's log. The
 * files to add come from the dialog the main process shows (`files.add`) or
 * from the clipboard, which it reads itself (`files.paste`), or are files
 * dropped on a screen, whose paths the bridge alone reads and sends
 * (`files.addDropped`).
 */
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type {
  AddFilesResult,
  ClientFiles,
  ClientFolderStatus,
  EnquiryFiles,
  EnquiryFilesAdded,
  FileLocation,
  FileLocationToConfirm,
  FileScanSummary,
  FileSearchPage,
  FileTag,
  FileTagRemoved,
  FileTagSummary,
  FilesTagged,
  MoveFilesResult,
  OpenFileResult,
  SealFilesResult,
  UnsealFilesResult,
  UpdatedFile
} from '@shared/contracts/files'
import { FILE_LOCATION_STEPS, type FileScanCause } from '@shared/domain/files'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { readsMailboxes } from '@shared/files-and-messages'
import { recordChange } from '../access/audit'
import { assertClientAccess, requireRole } from '../access/policy'
import { thisComputer } from '../app/lease'
import { registerPersonLinkCheck } from '../auth'
import { dataPaths } from '../app/paths'
import { setClientFoldersSource } from '../backup/client-folders'
import { backupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import { setEmailFiles } from '../email/files'
import { addEnquiryFiles, addFiles, addSealedFiles, MOST_FILES_ADDED, TOO_MANY_FILES, type AddDeps } from '../files/add'
import { filesNamed, forgetFile, moveFiles, updateFile, type ChangeDeps } from '../files/change'
import { pastedPictureName, readClipboardForFiling, withPastedPicture } from '../files/clipboard'
import type { FileScansRow } from '../db/schema.generated'
import { folderOfEnquiry, listEnquiryFiles, openEnquiryFile, openEnquiryFolder, showEnquiryFile } from '../files/enquiry-files'
import { countClientFiles, countFilesAddedBy, ensureFolderRow, forgetFoldersMade, makeFirstFolder, remakeFolder } from '../files/folders'
import { clientFoldersForBackup } from '../files/for-backups'
import { emailFilesOf } from '../files/for-email'
import { listClientFiles } from '../files/listing'
import { openClientFolder, openFile, showFile, type OpenDeps } from '../files/open'
import { checkLocation, locationState, markerFile, newLocationId, practiceLocation, recordPracticeLocation, writeMarker, writePcPath } from '../files/location'
import { searchFiles } from '../files/search'
import { sealFiles, unsealFiles } from '../files/seal'
import { reconcileSealed } from '../files/sealed-index'
import { filesSwitches, requireClientFolders, requireEnquiries } from '../files/switch'
import { listTags, MAX_FILES_TAGGED, removeTag, saveTag, setTags, taxYearTag } from '../files/tags'
import { registerJob } from '../jobs'
import { registerClientChangeListener, registerClientDeleteCheck } from '../records/clients'
import type { DocumentDeps } from '../records/comms/documents'
import { commsPlatform } from '../records/comms/platform'
import type { HandlerContext } from './context'
import { conflict, invalid, UserFacingError } from './errors'
import { errorWord, logRun, placePaths, scanJob, scanWhenReady, watchJob, type NotReady, type ScanAttempt } from './files-jobs'
import { record, requiredId } from './input'
import { handle } from './registry'

// The domain's two jobs are in files-jobs.ts; their names are passed on from here, where they were.
export { FILES_SCAN_JOB, FILES_WATCH_JOB, SCAN_TIMING, WATCH_TIMING, setWatchHost, type WatchHost } from './files-jobs'

/** A scan of the client folders as a screen is told of it: what its record holds, which names no client, file or path. */
function scanSummary(row: FileScansRow): FileScanSummary {
  return {
    cause: row.cause as FileScanCause,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    complete: row.complete === 1,
    folders: row.folders,
    files: row.files,
    added: row.added,
    changed: row.changed,
    moved: row.moved,
    missing: row.missing,
    back: row.back,
    leftOver: row.left_over,
    problem: row.problem
  }
}

/** The last scan of the client folders, or null when there has been none. */
function lastScan(db: Db): FileScanSummary | null {
  const row = db.prepare('SELECT * FROM file_scans ORDER BY started_at DESC, id DESC LIMIT 1').get() as FileScansRow | undefined
  return row ? scanSummary(row) : null
}

/** Where the place stands on this PC, as this person may be told: staff the state alone, a manager or a partner the rest. */
async function locationFor(db: Db, actor: Actor): Promise<FileLocation> {
  const found = await locationState(db, { pcFolder: placePaths()?.pcFolder })
  // With no place chosen there is nothing more to tell anyone.
  if (found.state === 'unset' || !roleAtLeast(actor.role, 'manager')) return { state: found.state }
  const chosenAt = practiceLocation(db)?.chosenAt
  return {
    state: found.state,
    ...(chosenAt ? { chosenAt } : {}),
    ...('path' in found ? { path: found.path } : {}),
    ...(found.state === 'mismatch' ? { mismatch: found.reason } : {}),
    ...(found.state === 'unconnected' && found.newerFile ? { newerFile: true } : {}),
    lastScan: lastScan(db)
  }
}

/** How long a folder named by a `confirm` answer's token is kept: half an hour, as a folder chosen for the practice's data is (app/network-folder.ts). */
export const CONFIRM_FOLDER_MS = 30 * 60_000

type ConfirmStep = 'choose' | 'connect'

/** How a PC came to be connected, as the audit log and the app's log say it. */
const CONNECTED = {
  connected: { action: 'files.location.connect', summary: 'Connected a PC to the client folders', logged: 'This PC was connected to the client folders.' },
  adopted: {
    action: 'files.location.adopt',
    summary: 'Confirmed a folder that had lost its marker as the practice’s client folders',
    logged: 'A folder that had lost its marker was confirmed as the client folders, and this PC was connected to it.'
  },
  again: {
    action: 'files.location.startAgain',
    summary: 'Started the practice’s client folders again in an empty folder',
    logged: 'The client folders were started again in an empty folder, and this PC was connected to it.'
  }
} as const

/** Folders the main process showed in its dialog and is asking about, by token: who chose, in which step, and until when. Kept in memory only. */
const toConfirm = new Map<string, { folder: string; actorId: number; step: ConfirmStep; empty: boolean; until: number }>()

/** Forgets every folder waiting on a person's confirmation (for tests). */
export function forgetFoldersToConfirm(): void {
  toConfirm.clear()
}

/** A question about the folder, with a token that names it for one further call. `empty` when the question is about an empty one. */
function askAbout(folder: string, actor: Actor, step: ConfirmStep, now: Date, message: string, empty = false): FileLocationToConfirm {
  const at = now.getTime()
  for (const [token, entry] of toConfirm) if (entry.until < at) toConfirm.delete(token)
  const token = randomUUID()
  toConfirm.set(token, { folder, actorId: actor.id, step, empty, until: at + CONFIRM_FOLDER_MS })
  return { confirm: 'own', token, message }
}

/** The folder a token names, and whether the question was about an empty one: for the person and the step it was given for, in time, and once only. */
function confirmedFolder(token: string, actor: Actor, step: ConfirmStep, now: Date): { folder: string; empty: boolean } {
  const entry = toConfirm.get(token)
  if (!entry || entry.until < now.getTime() || entry.actorId !== actor.id || entry.step !== step) throw invalid('Choose the folder again.', 'token')
  toConfirm.delete(token)
  return { folder: entry.folder, empty: entry.empty }
}

/** What a screen may send when a place is chosen or a PC connected: nothing, or the token of a `confirm` answer. Anything else, a path above all, is refused. */
function tokenOf(req: unknown): string | null {
  if (req === undefined || req === null) return null
  if (typeof req !== 'object' || Array.isArray(req)) throw invalid('The folder is chosen in the window AETERNA CRM shows, so nothing else is sent with it.')
  const body = req as Record<string, unknown>
  for (const key of Object.keys(body)) {
    if (key !== 'token') throw invalid('The folder is chosen in the window AETERNA CRM shows, never sent by a screen.', key)
  }
  if (body.token === undefined || body.token === null) return null
  if (typeof body.token !== 'string' || !body.token.trim()) throw invalid('Choose the folder again.', 'token')
  return body.token.trim()
}

const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)

const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** Why a client's files can't be worked on from this PC, by where the place stands: what the person can do about it, and never the path, which staff are not told. */
const NOT_READY_HERE: Record<NotReady, string> = {
  unset: 'The client folders have no place yet. A partner chooses it in Settings → Client folders.',
  unconnected: 'This PC isn’t connected to the client folders. A manager or a partner connects it in Settings → Client folders.',
  unreachable: 'The client folders can’t be reached from this PC just now. Check that the drive is plugged in or the share is on, then try again.',
  mismatch: 'The folder this PC is connected to isn’t the practice’s client folders. Settings → Client folders says why.'
}

/** What an action on a client's files needs of this PC: its path to the place, found ready just now, and the app's own data folder. Refused in words while the place is not ready here. */
export async function readyPlace(db: Db): Promise<AddDeps> {
  const found = await locationState(db, { pcFolder: placePaths()?.pcFolder })
  if (found.state !== 'ready') throw conflict(NOT_READY_HERE[found.state])
  // A place is ready only through this PC's own folder, so the data folder's paths are set.
  return { root: found.path, dataRoot: dataPaths().root }
}

/** What the documents store needs, for a sealed file: its folders are the app's own, so no place has to be ready. */
const documentDeps = (): DocumentDeps => ({ documentsRoot: dataPaths().documents, dataRoot: dataPaths().root, platform: commsPlatform() })

/** An add whose request can go ahead: the client it is for, whether its files are added sealed, and the adding itself, which tells the open screens when anything was added. */
interface SettledAdd {
  clientId: number
  sealed: boolean
  add: (sources: readonly string[]) => Promise<AddFilesResult>
}

/**
 * Settles everything that would refuse a request to add files, before the
 * person is asked to choose any or the clipboard is read. A path a screen
 * sends is never read, looked at or kept (04_TRD §5.8): a request that
 * carries `paths` is refused in the words given. Null where the paths are
 * the bridge's (`files.addDropped`).
 */
async function settledAdd(req: unknown, ctx: HandlerContext, noPaths: string | null): Promise<SettledAdd> {
  const actor = ctx.requireActor()
  const body = record(req)
  if (noPaths !== null && Object.prototype.hasOwnProperty.call(body, 'paths')) throw invalid(noPaths, 'paths')
  const clientId = clientIdOf(req)
  assertClientAccess(ctx.db, actor, clientId)
  // Sealed from the start (08 §5.5): the files go straight into the encrypted store, so no place has to be ready and no sub-folder can be named.
  const sealed = body.sealAs !== undefined && body.sealAs !== null
  if (sealed && body.subFolder !== undefined && body.subFolder !== null) throw invalid('A sealed file is kept in the encrypted store, not in a sub-folder. Choose one or the other.', 'subFolder')
  const place = sealed ? null : await readyPlace(ctx.db)
  // A client added since the last scan gets their folder with their first file, as one whose email is filed does.
  if (place !== null) await makeFirstFolder(ctx.db, clientId, place, ctx.now())
  const add = async (sources: readonly string[]): Promise<AddFilesResult> => {
    const result =
      place === null
        ? await addSealedFiles(ctx.db, actor, { clientId, sealAs: body.sealAs }, sources, 'app', documentDeps(), ctx.now())
        : await addFiles(ctx.db, actor, { clientId, subFolder: body.subFolder }, sources, 'app', place, ctx.now())
    if (result.added.length > 0) filesChanged(ctx, [clientId])
    return result
  }
  // An add of no files settles what is left that would refuse the request: the category, the sub-folder, the client's folder.
  await add([])
  return { clientId, sealed, add }
}

/** Settles, as settledAdd() does for a client's, everything that would refuse a request to add files to an enquiry's folder (block 11C), and gives the adding itself. */
async function settledEnquiryAdd(req: unknown, ctx: HandlerContext, noPaths: string | null): Promise<(sources: readonly string[]) => Promise<EnquiryFilesAdded>> {
  requireEnquiries()
  requireClientFolders()
  const actor = ctx.requireActor()
  const body = record(req)
  if (noPaths !== null && Object.prototype.hasOwnProperty.call(body, 'paths')) throw invalid(noPaths, 'paths')
  const folderId = folderOfEnquiry(ctx.db, actor, req, 'add', ctx.now())
  const place = await readyPlace(ctx.db)
  const add = async (sources: readonly string[]): Promise<EnquiryFilesAdded> => {
    const { added, skipped } = await addEnquiryFiles(ctx.db, actor, { folderId, subFolder: body.subFolder }, sources, 'app', place, ctx.now())
    if (added.length > 0) ctx.emit('files.changed', { clientIds: [], enquiries: true, at: ctx.now().toISOString() })
    return { added, skipped, cancelled: false }
  }
  await add([])
  return add
}

/** Files what the clipboard holds, by the adding given. */
async function addFromClipboard<T>(add: (sources: readonly string[]) => Promise<T>, now: Date): Promise<T> {
  const held = await readClipboardForFiling()
  if (held === null) throw invalid('There is nothing on the clipboard that can be filed.', 'clipboard')
  return held.kind === 'file' ? add([held.path]) : withPastedPicture(held.png, pastedPictureName(now), (path) => add([path]))
}

const ONLY_THE_DIALOG = 'Files are added only through the file dialog: choose them there.'
const ONLY_THE_CLIPBOARD = 'A paste adds what the clipboard holds: no file can be named.'

/** The paths the bridge read from the files dropped on a screen: whole paths, at most as many as one add takes, each once. What is at each is looked at by the add. */
function droppedPaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid('Drop at least one file.', 'paths')
  if (value.length > MOST_FILES_ADDED) throw invalid(TOO_MANY_FILES, 'paths')
  if (!value.every((path) => typeof path === 'string' && isAbsolute(path) && !path.includes('\0'))) throw invalid('Each dropped file is named by its whole path.', 'paths')
  return [...new Set(value as string[])]
}

/** What opening and showing need. The place is asked for only when a file in a folder is to be reached, and the documents store only for a sealed file. */
export const openDeps = (db: Db): OpenDeps => ({ place: () => readyPlace(db), platform: commsPlatform(), documents: documentDeps })

/** What renaming, moving, sealing and unsealing need. The place is asked for only when a file in a folder is to be reached or put there, and the documents store only for a sealed file or one to seal. */
const changeDeps = (db: Db): ChangeDeps => ({ place: () => readyPlace(db), documents: documentDeps })

/**
 * The client of each file a request names, as the records stand before the
 * change: who is told afterwards that their files changed. An id that is no
 * record's, or not a whole number, is left out; what a request may name is
 * the action's own to check. Every file an action here changes is in a
 * client's folder (fileFor()), so each has a client.
 */
function clientsOf(db: Db, ids: unknown): Map<number, number> {
  const named = (Array.isArray(ids) ? ids : [ids]).filter((id) => Number.isSafeInteger(id))
  const rows = db.prepare('SELECT f.id, ff.client_id FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE f.id IN (SELECT value FROM json_each(?))').all(JSON.stringify(named))
  return new Map((rows as Array<{ id: number; client_id: number }>).map((row) => [row.id, row.client_id]))
}

/** The most tax years one request puts on files: the picker offers the year in progress and the six before it. */
export const MOST_TAX_YEARS = 20

/** The tags a request names by their ids, or none when it names none. */
function tagIds(value: unknown, field: string): number[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid('Choose the tags from the list.', field)
  return value.map((id) => requiredId(id, field, 'The tag'))
}

/** Tells open screens that the records of these clients' files changed. */
const filesChanged = (ctx: HandlerContext, clientIds: readonly number[]): void => ctx.emit('files.changed', { clientIds: [...new Set(clientIds)].sort((a, b) => a - b), at: ctx.now().toISOString() })

/** How long Scan now may read files' content for (08 §5.7). */
export const SCAN_NOW_BUDGET_MS = 10 * 60_000

/** Why the client folders can't be scanned from this PC, by where the place stands: what a member of staff can do about it, and never the path, which staff are not told. */
const CANNOT_SCAN: Record<NotReady, string> = {
  unset: 'The client folders have no place yet, so there is nothing to scan. A partner chooses the place in Settings → Client folders.',
  unconnected: 'This PC isn’t connected to the client folders, so it can’t scan them. A manager or a partner connects it in Settings → Client folders.',
  unreachable: 'The client folders can’t be reached from this PC just now, so they can’t be scanned. Check that the drive is plugged in or the share is on, then scan again.',
  mismatch: 'The folder this PC is connected to isn’t the practice’s client folders, so it wasn’t scanned. Settings → Client folders says why.'
}

export function registerFilesHandlers(): void {
  // ── What files keep ───────────────────────────────────────────────────────
  // Registered whichever way a copy is switched: they only count rows, and a refusal should be in words in every copy.
  registerClientDeleteCheck({
    id: 'files.clientFiles',
    count: countClientFiles,
    describe: (n) => many(n, 'file in its client folder', 'files in its client folder')
  })
  registerPersonLinkCheck({
    id: 'files.addedBy',
    count: countFilesAddedBy,
    describe: (n) => many(n, 'client file they added', 'client files they added')
  })
  // A new client's folder record is made inside the change that makes the client; nothing touches the disk (folders.ts).
  if (filesSwitches().clientFolders) {
    registerClientChangeListener({
      id: 'files.folders',
      onChange: (db, change, ctx) => {
        if (change.kind === 'created') ensureFolderRow(db, change.clientId, ctx.actor, ctx.now)
      }
    })
    registerJob(scanJob())
    registerJob(watchJob())
  }
  // While they are switched on, every backup holds the client folders' files too, and asks where they are as it is made (08 §5.6).
  setClientFoldersSource(filesSwitches().clientFolders ? (db) => clientFoldersForBackup(db, { pcFolder: placePaths()?.pcFolder }) : null)
  // With the mailboxes switched on too, emails go with a client's files, and what was sent is kept in its folder (08 §7.4).
  setEmailFiles(filesSwitches().clientFolders && readsMailboxes(filesSwitches()) ? emailFilesOf((db) => ({ ...openDeps(db), placeOrNone: () => (practiceLocation(db) ? readyPlace(db) : Promise.resolve(null)) })) : null)

  // ── The client-folders place ──────────────────────────────────────────────
  handle('fileLocation.get', async (_req, ctx): Promise<FileLocation> => {
    const actor = ctx.requireActor()
    if (!filesSwitches().clientFolders) return { state: 'off' }
    return locationFor(ctx.db, actor)
  })

  handle('fileLocation.choose', async (req, ctx): Promise<FileLocation | FileLocationToConfirm | null> => {
    requireClientFolders()
    const actor = requireRole(ctx.actor, 'partner', FILE_LOCATION_STEPS.choose)
    const token = tokenOf(req)
    const paths = placePaths()
    if (!paths) throw new UserFacingError('unavailable', 'AETERNA CRM’s data folder isn’t ready yet. Try again in a moment.')
    if (practiceLocation(ctx.db)) {
      throw conflict('The client folders already have a place. To move them, move the folder outside the app, then connect this PC to it.')
    }
    if (!paths.pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so a place can’t be chosen from it.')

    // A token names a folder this person chose in the dialog and has now confirmed; without one the dialog is shown.
    const folder = token ? confirmedFolder(token, actor, 'choose', ctx.now()).folder : await backupPlatform().chooseFolder('Choose where client folders are kept')
    if (!folder) return null
    // The folder is checked on every call, so one that changed between the question and the answer is caught.
    const checked = await checkLocation(folder, paths, { practiceId: null, confirmedOwn: token !== null })
    if (!checked.ok) {
      if (checked.reason !== 'not_empty') throw conflict(checked.message)
      return askAbout(
        folder,
        actor,
        'choose',
        ctx.now(),
        // What a pass will do there is said before the folder is taken (OD-159 (b)): nobody should find a new folder beside each of their own unwarned.
        'That folder already has things in it. If they are this practice’s own client folders, AETERNA CRM uses the folder as it is. ' +
          'A folder whose name starts with a client’s code becomes that client’s folder, and every other client gets a new one. ' +
          'Nothing already there is moved, renamed or deleted. If they are anything else, choose an empty folder.'
      )
    }

    // The marker first, then the record that a place exists, then this PC's path. A failure leaves nothing chosen.
    const id = newLocationId()
    await writeMarker(checked.path, id)
    try {
      ctx.db.transaction(() => {
        recordPracticeLocation(ctx.db, id, actor.id, ctx.now())
        recordChange(
          ctx.db,
          actor,
          { action: 'files.location.choose', entity: 'file_location', entityId: id, summary: 'Chose where client folders are kept', after: { id, alreadyHeldFolders: !checked.empty } },
          ctx.now()
        )
      })()
    } catch (err) {
      rmSync(markerFile(checked.path), { force: true })
      throw err
    }
    writePcPath(paths.pcFolder, id, checked.path, ctx.now())
    ctx.log.info('The place for client folders was chosen.')
    return locationFor(ctx.db, actor)
  })

  handle('fileLocation.connect', async (req, ctx): Promise<FileLocation | FileLocationToConfirm | null> => {
    requireClientFolders()
    const actor = requireRole(ctx.actor, 'manager', FILE_LOCATION_STEPS.connect)
    const token = tokenOf(req)
    // Saying that a folder with no marker is the practice's own is a partner's call, settled before anything is looked at.
    if (token) requireRole(actor, 'partner', 'confirm that a folder holds the practice’s client folders')
    const paths = placePaths()
    if (!paths) throw new UserFacingError('unavailable', 'AETERNA CRM’s data folder isn’t ready yet. Try again in a moment.')
    const practice = practiceLocation(ctx.db)
    if (!practice) throw conflict('The client folders have no place yet. A partner chooses it first.')
    const { pcFolder } = paths
    if (!pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so it can’t be connected.')

    // A token names a folder this partner chose in the dialog and has now confirmed; without one the dialog is shown.
    const confirmed = token ? confirmedFolder(token, actor, 'connect', ctx.now()) : null
    const folder = confirmed ? confirmed.folder : await backupPlatform().chooseFolder('Choose the folder that holds the practice’s client folders')
    if (!folder) return null
    const checked = await checkLocation(folder, paths, { practiceId: practice.id, confirmedOwn: token !== null })
    if (!checked.ok) {
      if (checked.reason !== 'not_empty') throw conflict(checked.message)
      // Things in it and no marker of this practice: a partner is asked; anyone else is told who can say.
      if (!roleAtLeast(actor.role, 'partner')) {
        throw conflict('That folder isn’t marked as this practice’s client folders. If it does hold them, a partner can confirm that and connect it.')
      }
      return askAbout(
        folder,
        actor,
        'connect',
        ctx.now(),
        'That folder isn’t marked as this practice’s client folders: the small file that marks it is missing or can’t be read. ' +
          'If it is the folder that holds them, AETERNA CRM marks it again and connects this PC. ' +
          'A client with no folder there gets a new one, and nothing already there is moved, renamed or deleted. If it is anything else, choose the right folder.'
      )
    }
    // The place already has folders somewhere, so an empty folder isn't it. When they are lost it can take its place: a partner's word, for a folder asked about as empty and empty still.
    const again = checked.marker === 'none' && checked.empty
    if (again && !confirmed?.empty) {
      if (confirmed || !roleAtLeast(actor.role, 'partner')) {
        throw conflict('That folder is empty, so it isn’t where the practice’s client folders are. Choose the folder that holds them. If they are lost, a partner can start them again in an empty folder.')
      }
      return askAbout(
        folder,
        actor,
        'connect',
        ctx.now(),
        'That folder is empty, so it isn’t where the practice’s client folders are. If they still exist, choose the folder that holds them. ' +
          'If they are lost, AETERNA CRM can start them again here: every client gets a new folder, and a partner can put the files back from a backup in Settings → Backups. ' +
          'Every other PC must then be connected to this folder too.',
        true
      )
    }
    if (confirmed?.empty && !again && checked.marker === 'none') throw invalid('Choose the folder again.', 'token')

    // A folder that lost its marker gets it back first; then the record and this PC's path together. A failure leaves things as they were.
    const adopted = checked.marker === 'none'
    const how = CONNECTED[again ? 'again' : adopted ? 'adopted' : 'connected']
    const pc = thisComputer().pc
    if (adopted) await writeMarker(checked.path, practice.id)
    try {
      ctx.db.transaction(() => {
        if (again) forgetFoldersMade(ctx.db, actor.id, ctx.now())
        recordChange(
          ctx.db,
          actor,
          { action: how.action, entity: 'file_location', entityId: practice.id, summary: how.summary, after: { id: practice.id, pc } },
          ctx.now()
        )
        writePcPath(pcFolder, practice.id, checked.path, ctx.now())
      })()
    } catch (err) {
      if (adopted) rmSync(markerFile(checked.path), { force: true })
      throw err
    }
    ctx.log.info(how.logged)
    return locationFor(ctx.db, actor)
  })

  handle('fileLocation.open', async (_req, ctx) => {
    requireClientFolders()
    requireRole(ctx.actor, 'manager', 'open the client folders')
    const found = await locationState(ctx.db, { pcFolder: placePaths()?.pcFolder })
    if (found.state !== 'ready') throw conflict('The client folders can’t be opened from this PC just now. Settings → Client folders says why.')
    // The system's own words may hold the path, so they are neither passed on nor logged.
    const problem = await backupPlatform().openPath(found.path)
    if (problem) throw new UserFacingError('unavailable', 'The client folders couldn’t be opened in a window on this PC.')
    return { opened: true as const }
  })

  handle('files.scanNow', async (_req, ctx): Promise<FileScanSummary> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    let run: ScanAttempt
    try {
      run = await scanWhenReady(ctx.db, { cause: 'manual', budgetMs: SCAN_NOW_BUDGET_MS, startedBy: actor.id }, ctx.now(), ctx.emit)
    } catch (err) {
      // A fault's own words can hold a path or a file's name, so the log is given its code and the person words of the app's own.
      ctx.log.error(`Scan now stopped on an error (${errorWord(err)}).`)
      throw new UserFacingError('internal', 'The scan stopped on an error and didn’t finish. Scan again; if it keeps stopping, contact support with the app’s log, which has the error’s code.')
    }
    if (!run.ran) throw conflict(CANNOT_SCAN[run.state])
    logRun(ctx.log, run)
    return scanSummary(ctx.db.prepare('SELECT * FROM file_scans WHERE id = ?').get(run.scanId) as FileScansRow)
  })

  // ── Tags (08 §5.3). The rules are src/main/files/tags.ts; nothing here touches a file or the place. ──

  handle('fileTags.list', async (_req, ctx): Promise<FileTag[]> => {
    requireClientFolders()
    return listTags(ctx.db, ctx.requireActor())
  })

  handle('fileTags.save', async (req, ctx): Promise<FileTagSummary> => {
    requireClientFolders()
    return saveTag(ctx.db, ctx.requireActor(), req, ctx.now())
  })

  handle('fileTags.remove', async (req, ctx): Promise<FileTagRemoved> => {
    requireClientFolders()
    return removeTag(ctx.db, ctx.requireActor(), req, ctx.now())
  })

  // ── A client's files (08 §5.3, §5.4). The rules are src/main/files/listing.ts and the modules beside it. ──

  handle('files.list', async (req, ctx): Promise<ClientFiles> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clientId = clientIdOf(req)
    // Whether the person may see the client is settled before the place is looked at.
    assertClientAccess(ctx.db, actor, clientId)
    // A stored document with no record yet is given one as the list is read, at the app's own time (sealed-index.ts).
    return listClientFiles(ctx.db, actor, clientId, { location: await locationState(ctx.db, { pcFolder: placePaths()?.pcFolder }), now: ctx.now() })
  })

  handle('files.search', async (req, ctx): Promise<FileSearchPage> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    // Every stored document is a sealed file of its client's: one with no record yet is given it before the index is searched, as a list and a scan give it (sealed-index.ts).
    reconcileSealed(ctx.db, null, ctx.now())
    return searchFiles(ctx.db, actor, req)
  })

  handle('files.add', async (req, ctx): Promise<AddFilesResult> => {
    requireClientFolders()
    const { clientId, sealed, add } = await settledAdd(req, ctx, ONLY_THE_DIALOG)
    const client = ctx.db.prepare('SELECT name FROM clients WHERE id = ?').pluck().get(clientId) as string
    const chosen = await commsPlatform().chooseDocuments(sealed ? `Add sealed files for ${client}` : `Add files for ${client}`)
    return chosen ? add(chosen) : { added: [], skipped: [], cancelled: true }
  })

  handle('files.paste', async (req, ctx): Promise<AddFilesResult> => {
    requireClientFolders()
    const { add } = await settledAdd(req, ctx, ONLY_THE_CLIPBOARD)
    return addFromClipboard(add, ctx.now())
  })

  handle('files.addDropped', async (req, ctx): Promise<AddFilesResult> => {
    requireClientFolders()
    const paths = droppedPaths(record(req).paths)
    const { add } = await settledAdd(req, ctx, null)
    return add(paths)
  })

  handle('files.open', async (req, ctx): Promise<OpenFileResult> => {
    requireClientFolders()
    return openFile(ctx.db, ctx.requireActor(), req, openDeps(ctx.db))
  })

  handle('files.show', async (req, ctx): Promise<void> => {
    requireClientFolders()
    await showFile(ctx.db, ctx.requireActor(), req, openDeps(ctx.db))
  })

  handle('files.openFolder', async (req, ctx): Promise<void> => {
    requireClientFolders()
    await openClientFolder(ctx.db, ctx.requireActor(), req, openDeps(ctx.db))
  })

  handle('files.makeFolder', async (req, ctx): Promise<ClientFolderStatus> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clientId = clientIdOf(req)
    assertClientAccess(ctx.db, actor, clientId)
    const { root } = await readyPlace(ctx.db)
    // It makes the record where there is none, takes a folder that is there after all, and refuses in words where a pass would record a problem.
    const folder = await remakeFolder(ctx.db, root, clientId, actor, ctx.now())
    filesChanged(ctx, [clientId])
    return { name: folder.folderName, state: 'made', path: join(root, folder.folderName) }
  })

  handle('files.update', async (req, ctx): Promise<UpdatedFile> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clients = clientsOf(ctx.db, record(req).id)
    const updated = await updateFile(ctx.db, actor, req, changeDeps(ctx.db), ctx.now())
    filesChanged(ctx, [...clients.values()])
    return updated
  })

  handle('files.move', async (req, ctx): Promise<MoveFilesResult> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const from = clientsOf(ctx.db, record(req).ids)
    const result = await moveFiles(ctx.db, actor, req, changeDeps(ctx.db), ctx.now())
    // Both the client a file left and the one it went to have another list of files now.
    if (result.moved.length > 0) filesChanged(ctx, result.moved.flatMap((file) => [from.get(file.id) as number, file.clientId]))
    return result
  })

  handle('files.tag', async (req, ctx): Promise<FilesTagged> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const body = record(req)
    // Every file must be of a client the person may see, or nothing is done: setTags() leaves that to its caller.
    const files = filesNamed(ctx.db, actor, body.ids, MAX_FILES_TAGGED, { none: 'Choose at least one file.', tooMany: `Tags can be changed on ${MAX_FILES_TAGGED} files at a time at most.` })
    const add = tagIds(body.add, 'add')
    const remove = tagIds(body.remove, 'remove')
    const years: unknown = body.taxYears ?? []
    if (!Array.isArray(years)) throw invalid('Choose the tax years from the list.', 'taxYears')
    if (years.length > MOST_TAX_YEARS) throw invalid(`Choose at most ${MOST_TAX_YEARS} tax years at a time.`, 'taxYears')
    // A tax year is turned into its tag first, and made if the list has none for it yet. If the tags then can't be set, the year is not made either.
    const done = ctx.db.transaction(() => {
      const yearTags = years.map((year) => taxYearTag(ctx.db, actor, year, ctx.now()).id)
      return setTags(ctx.db, actor, files.map((file) => file.id), [...add, ...yearTags], remove, ctx.now())
    })()
    if (done.put + done.takenOff > 0) filesChanged(ctx, files.map((file) => file.client_id))
    return done
  })

  handle('files.forget', async (req, ctx): Promise<void> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clients = clientsOf(ctx.db, record(req).id)
    forgetFile(ctx.db, actor, req, ctx.now())
    filesChanged(ctx, [...clients.values()])
  })

  // ── The sealed store (08 §5.5). The rules are src/main/files/seal.ts, and the store itself is the comms domain's documents. ──

  handle('files.seal', async (req, ctx): Promise<SealFilesResult> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clients = clientsOf(ctx.db, record(req).ids)
    const result = await sealFiles(ctx.db, actor, req, changeDeps(ctx.db), ctx.now())
    // A file that stayed where it was changed nobody's list.
    if (result.sealed.length > 0) filesChanged(ctx, result.sealed.map((file) => clients.get(file.id) as number))
    return result
  })

  handle('files.unseal', async (req, ctx): Promise<UnsealFilesResult> => {
    requireClientFolders()
    const actor = ctx.requireActor()
    const clients = clientsOf(ctx.db, record(req).ids)
    const result = await unsealFiles(ctx.db, actor, req, changeDeps(ctx.db), ctx.now())
    if (result.unsealed.length > 0) filesChanged(ctx, result.unsealed.map((file) => clients.get(file.id) as number))
    return result
  })

  // ── An enquiry's files (block 11C). Who may is the intake domain's to say (files/enquiry-folders.ts). ──
  const enquiryCaller = (ctx: HandlerContext): Actor => {
    requireEnquiries()
    requireClientFolders()
    return ctx.requireActor()
  }

  handle('enquiryFiles.list', async (req, ctx): Promise<EnquiryFiles> => {
    const actor = enquiryCaller(ctx)
    const { state } = await locationState(ctx.db, { pcFolder: placePaths()?.pcFolder })
    return listEnquiryFiles(ctx.db, actor, req, state, ctx.now())
  })

  handle('enquiryFiles.add', async (req, ctx): Promise<EnquiryFilesAdded> => {
    const add = await settledEnquiryAdd(req, ctx, ONLY_THE_DIALOG)
    const chosen = await commsPlatform().chooseDocuments('Add files for this enquiry')
    return chosen ? add(chosen) : { added: [], skipped: [], cancelled: true }
  })

  handle('enquiryFiles.paste', async (req, ctx): Promise<EnquiryFilesAdded> => addFromClipboard(await settledEnquiryAdd(req, ctx, ONLY_THE_CLIPBOARD), ctx.now()))
  handle('enquiryFiles.addDropped', async (req, ctx): Promise<EnquiryFilesAdded> => {
    enquiryCaller(ctx)
    const paths = droppedPaths(record(req).paths)
    return (await settledEnquiryAdd(req, ctx, null))(paths)
  })
  handle('enquiryFiles.open', (req, ctx) => openEnquiryFile(ctx.db, enquiryCaller(ctx), req, openDeps(ctx.db), ctx.now()))
  handle('enquiryFiles.show', (req, ctx) => showEnquiryFile(ctx.db, enquiryCaller(ctx), req, openDeps(ctx.db), ctx.now()))
  handle('enquiryFiles.openFolder', (req, ctx) => openEnquiryFolder(ctx.db, enquiryCaller(ctx), req, openDeps(ctx.db), ctx.now()))
}
