/**
 * IPC handlers for the files domain: the place the practice's client folders
 * are kept, each client's folder and its files, and the tags on them (block
 * 11B, docs/08_Client_Files_Messages_Onboarding.md §5). The rules live in
 * src/main/files/.
 *
 * Every handler but `fileLocation.get` starts with requireClientFolders(),
 * so while the `clientFolders` switch is off the domain answers
 * `unavailable` and looks at nothing; `fileLocation.get` says `off` in its
 * answer instead, so a screen can say so in words. The domain's jobs,
 * listeners and kept-record checks are registered only with the switch on.
 * The handlers arrive task by task (docs/06_Plan.md, block 11B).
 *
 * A folder is never taken from a screen (docs/04_TRD.md §5.8): the place is
 * chosen in the dialog the main process shows, and a request that carries a
 * path is refused before the dialog is asked. Where the person must confirm
 * a folder first, the screen is given a token for it, never the folder: the
 * main process keeps the folder it showed, for that person and that step,
 * and takes the token once. A path is told only to a manager or a partner,
 * and never written to the database, the audit log or the app's log.
 */
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import type { ChooseFileLocationInput, FileLocation, FileLocationToConfirm, FileScanSummary } from '@shared/contracts/files'
import type { FileScanCause } from '@shared/domain/files'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { thisComputer } from '../app/lease'
import { dataPaths, type DataPaths } from '../app/paths'
import { backupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import type { FileScansRow } from '../db/schema.generated'
import { checkLocation, locationState, markerFile, newLocationId, practiceLocation, recordPracticeLocation, writeMarker, writePcPath } from '../files/location'
import { filesSwitches, requireClientFolders } from '../files/switch'
import { conflict, invalid, UserFacingError } from './errors'
import { handle } from './registry'

/** The data folder's paths, or null where start-up has not set them. */
function placePaths(): Pick<DataPaths, 'root' | 'pcFolder'> | null {
  try {
    return dataPaths()
  } catch {
    return null
  }
}

/** The last scan of the client folders, or null when there has been none. The scan's own module takes this over (P11.24). */
function lastScan(db: Db): FileScanSummary | null {
  const row = db.prepare('SELECT * FROM file_scans ORDER BY started_at DESC, id DESC LIMIT 1').get() as FileScansRow | undefined
  if (!row) return null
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

/** Folders the main process showed in its dialog and is asking about, by token: who chose, in which step, and until when. Kept in memory only. */
const toConfirm = new Map<string, { folder: string; actorId: number; step: ConfirmStep; until: number }>()

/** Forgets every folder waiting on a person's confirmation (for tests). */
export function forgetFoldersToConfirm(): void {
  toConfirm.clear()
}

/** A question about the folder, with a token that names it for one further call. */
function askAbout(folder: string, actor: Actor, step: ConfirmStep, now: Date, message: string): FileLocationToConfirm {
  const at = now.getTime()
  for (const [token, entry] of toConfirm) if (entry.until < at) toConfirm.delete(token)
  const token = randomUUID()
  toConfirm.set(token, { folder, actorId: actor.id, step, until: at + CONFIRM_FOLDER_MS })
  return { confirm: 'own', token, message }
}

/** The folder a token names: for the person and the step it was given for, in time, and once only. */
function confirmedFolder(token: string, actor: Actor, step: ConfirmStep, now: Date): string {
  const entry = toConfirm.get(token)
  if (!entry || entry.until < now.getTime() || entry.actorId !== actor.id || entry.step !== step) throw invalid('Choose the folder again.', 'token')
  toConfirm.delete(token)
  return entry.folder
}

/** What a screen may send when a place is chosen: nothing, or the token of a `confirm` answer. Anything else, a path above all, is refused. */
function tokenOf(req: unknown): string | null {
  if (req === undefined || req === null) return null
  if (typeof req !== 'object' || Array.isArray(req)) throw invalid('The folder is chosen in the window AETERNA CRM shows, so nothing else is sent with it.')
  const body = req as ChooseFileLocationInput & Record<string, unknown>
  for (const key of Object.keys(body)) {
    if (key !== 'token') throw invalid('The folder is chosen in the window AETERNA CRM shows, never sent by a screen.', key)
  }
  if (body.token === undefined || body.token === null) return null
  if (typeof body.token !== 'string' || !body.token.trim()) throw invalid('Choose the folder again.', 'token')
  return body.token.trim()
}

/** What a screen may send when a PC is connected: nothing, or `confirmOwn`. Anything else, a path above all, is refused. */
function connectInput(req: unknown): { confirmOwn: boolean } {
  if (req === undefined || req === null) return { confirmOwn: false }
  if (typeof req !== 'object' || Array.isArray(req)) throw invalid('The folder is chosen in the window AETERNA CRM shows, so nothing else is sent with it.')
  const body = req as Record<string, unknown>
  for (const key of Object.keys(body)) {
    if (key !== 'confirmOwn') throw invalid('The folder is chosen in the window AETERNA CRM shows, never sent by a screen.', key)
  }
  if (body.confirmOwn !== undefined && typeof body.confirmOwn !== 'boolean') throw invalid('Say yes or no to whether the folder holds this practice’s own client folders.', 'confirmOwn')
  return { confirmOwn: body.confirmOwn === true }
}

export function registerFilesHandlers(): void {
  // ── The client-folders place ──────────────────────────────────────────────
  handle('fileLocation.get', async (_req, ctx): Promise<FileLocation> => {
    const actor = ctx.requireActor()
    if (!filesSwitches().clientFolders) return { state: 'off' }
    return locationFor(ctx.db, actor)
  })

  handle('fileLocation.choose', async (req, ctx): Promise<FileLocation | FileLocationToConfirm | null> => {
    requireClientFolders()
    const actor = requireRole(ctx.actor, 'partner', 'choose where client folders are kept')
    const token = tokenOf(req)
    const paths = placePaths()
    if (!paths) throw new UserFacingError('unavailable', 'AETERNA CRM’s data folder isn’t ready yet. Try again in a moment.')
    if (practiceLocation(ctx.db)) {
      throw conflict('The client folders already have a place. To move them, move the folder outside the app, then connect this PC to it.')
    }
    if (!paths.pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so a place can’t be chosen from it.')

    // A token names a folder this person chose in the dialog and has now confirmed; without one the dialog is shown.
    const folder = token ? confirmedFolder(token, actor, 'choose', ctx.now()) : await backupPlatform().chooseFolder('Choose where client folders are kept')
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
        'That folder already has things in it. If they are this practice’s own client folders, AETERNA CRM uses the folder as it is and moves or changes nothing in it. If they are anything else, choose an empty folder.'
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

  handle('fileLocation.connect', async (req, ctx): Promise<FileLocation | null> => {
    requireClientFolders()
    const actor = requireRole(ctx.actor, 'manager', 'connect this PC to the client folders')
    const { confirmOwn } = connectInput(req)
    // Saying that a folder with no marker is the practice's own is a partner's call, settled before the dialog is asked.
    if (confirmOwn) requireRole(actor, 'partner', 'confirm that a folder holds the practice’s client folders')
    const paths = placePaths()
    if (!paths) throw new UserFacingError('unavailable', 'AETERNA CRM’s data folder isn’t ready yet. Try again in a moment.')
    const practice = practiceLocation(ctx.db)
    if (!practice) throw conflict('The client folders have no place yet. A partner chooses it first.')
    const { pcFolder } = paths
    if (!pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so it can’t be connected.')

    const folder = await backupPlatform().chooseFolder('Choose the folder that holds the practice’s client folders')
    if (!folder) return null
    const checked = await checkLocation(folder, paths, { practiceId: practice.id, confirmedOwn: confirmOwn })
    if (!checked.ok) {
      if (checked.reason !== 'not_empty') throw conflict(checked.message)
      // Things in it and no marker of this practice: only a partner's confirmation takes it.
      throw conflict('That folder isn’t marked as this practice’s client folders. If it does hold them, a partner can confirm that and connect it.', 'confirmOwn')
    }
    // The place already has folders somewhere, so an empty folder is never it, whatever was confirmed.
    if (checked.marker === 'none' && checked.empty) {
      throw conflict('That folder is empty, so it isn’t where the practice’s client folders are. Choose the folder that holds them.')
    }

    // A folder that lost its marker gets it back first; then the record and this PC's path together. A failure leaves things as they were.
    const adopted = checked.marker === 'none'
    const pc = thisComputer().pc
    if (adopted) await writeMarker(checked.path, practice.id)
    try {
      ctx.db.transaction(() => {
        recordChange(
          ctx.db,
          actor,
          adopted
            ? { action: 'files.location.adopt', entity: 'file_location', entityId: practice.id, summary: 'Confirmed a folder that had lost its marker as the practice’s client folders', after: { id: practice.id, pc } }
            : { action: 'files.location.connect', entity: 'file_location', entityId: practice.id, summary: 'Connected a PC to the client folders', after: { id: practice.id, pc } },
          ctx.now()
        )
        writePcPath(pcFolder, practice.id, checked.path, ctx.now())
      })()
    } catch (err) {
      if (adopted) rmSync(markerFile(checked.path), { force: true })
      throw err
    }
    ctx.log.info(adopted ? 'A folder that had lost its marker was confirmed as the client folders, and this PC was connected to it.' : 'This PC was connected to the client folders.')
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
}
