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
 * path is refused before the dialog is asked. A path is told only to a
 * manager or a partner, and never written to the database, the audit log or
 * the app's log.
 */
import { rmSync } from 'node:fs'
import type { ChooseFileLocationInput, FileLocation, FileScanSummary } from '@shared/contracts/files'
import type { FileScanCause } from '@shared/domain/files'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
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

/** What a screen may send when a place is chosen: nothing, or `confirmOwn`. Anything else, a path above all, is refused. */
function chooseInput(req: unknown): Required<ChooseFileLocationInput> {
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

  handle('fileLocation.choose', async (req, ctx): Promise<FileLocation | null> => {
    requireClientFolders()
    const actor = requireRole(ctx.actor, 'partner', 'choose where client folders are kept')
    const { confirmOwn } = chooseInput(req)
    const paths = placePaths()
    if (!paths) throw new UserFacingError('unavailable', 'AETERNA CRM’s data folder isn’t ready yet. Try again in a moment.')
    if (practiceLocation(ctx.db)) {
      throw conflict('The client folders already have a place. To move them, move the folder outside the app, then connect this PC to it.')
    }
    if (!paths.pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so a place can’t be chosen from it.')

    const folder = await backupPlatform().chooseFolder('Choose where client folders are kept')
    if (!folder) return null
    const checked = await checkLocation(folder, paths, { practiceId: null, confirmedOwn: confirmOwn })
    // `confirmOwn` as the field tells the screen that the person can confirm and choose again.
    if (!checked.ok) throw new UserFacingError('conflict', checked.message, checked.reason === 'not_empty' ? 'confirmOwn' : undefined)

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
}
