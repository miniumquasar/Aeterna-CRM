/**
 * What start-up does on a Mac alone, before the data folder is opened
 * (block 9I, OD-142). Electron is never imported here: index.ts passes the
 * parts of `app` and `dialog` it needs, so the tests run under plain Node.
 *
 * offerMoveToApplications (P9.72, the catalogue's M-185): an installed Mac
 * copy started from anywhere but /Applications (the disk image, Downloads)
 * asks once at each start whether to move itself there: 'Move to
 * Applications' or 'Not now'. Move calls app.moveToApplicationsFolder, which
 * quits and relaunches the app from /Applications when it succeeds; when a
 * copy of the same name is already there, the app asks before replacing it.
 * A run from source never asks, and off a Mac nothing is shown.
 *
 * noteNewBuild (P9.72a, the catalogue's M-188): the first start of each new
 * build on a Mac, before start-up first touches the key, tells the person
 * that macOS will ask again whether the app may use 'AETERNA CRM Safe
 * Storage' in the keychain (choose Always Allow; Deny keeps the data locked
 * until the recovery sheet is used), and may ask again about notifications
 * and folders, and that this happens at every update: the app is signed ad
 * hoc, so macOS sees each build as a new app (OD-136 (c)). The build is
 * known by its version and its program file's modified time (buildStamp),
 * kept in userData/last-build.json, written once the note is closed. A run
 * from source and every other platform read, write and show nothing.
 *
 *   const outcome = offerMoveToApplications({ platform: process.platform, installed, app, ask, log })
 *   if (outcome === 'moved') return // the app is relaunching from /Applications
 *   noteNewBuild({ platform: process.platform, installed, version, programFile, userData, ask, log })
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The message-box options this file uses: a subset of Electron's MessageBoxSyncOptions. */
export interface MacStartBox {
  type: 'question' | 'info' | 'warning'
  title: string
  message: string
  detail?: string
  buttons: string[]
  defaultId?: number
  cancelId?: number
  noLink?: boolean
}

/** What offerMoveToApplications needs of Electron's app. */
export interface MoveApp {
  isInApplicationsFolder(): boolean
  moveToApplicationsFolder(options?: { conflictHandler?: (conflictType: 'exists' | 'existsAndRunning') => boolean }): boolean
}

export interface MoveToApplicationsDeps {
  platform: string
  /** An installed copy (installedCopy(app)); false for a run from source. */
  installed: boolean
  app: MoveApp
  /** Shows a message box and answers the index of the button chosen (dialog.showMessageBoxSync). */
  ask(box: MacStartBox): number
  log?: { info(message: string): void; warn(message: string, err?: unknown): void }
}

/** What offerMoveToApplications did. */
export type MoveOutcome = 'not-mac' | 'from-source' | 'in-applications' | 'not-now' | 'moved' | 'not-moved' | 'failed'

const PRODUCT = 'AETERNA CRM'

/** The question asked of a Mac copy outside /Applications. */
export const MOVE_QUESTION: MacStartBox = {
  type: 'question',
  title: PRODUCT,
  message: 'Move AETERNA CRM to your Applications folder?',
  detail:
    'AETERNA CRM is running from outside the Applications folder, for example from the disk image or from Downloads. ' +
    'Moved there, it stays put when the disk image is ejected and starts from Launchpad and the Dock. ' +
    'It restarts from Applications; your data is not moved or changed.',
  buttons: ['Move to Applications', 'Not now'],
  defaultId: 0,
  cancelId: 1,
  noLink: true
}

/** The question asked when Applications already holds a copy of the same name. */
export function replaceQuestion(conflictType: 'exists' | 'existsAndRunning'): MacStartBox {
  return {
    type: 'warning',
    title: PRODUCT,
    message:
      conflictType === 'existsAndRunning'
        ? 'Another copy of AETERNA CRM in Applications is running.'
        : 'The Applications folder already has a copy of AETERNA CRM.',
    detail:
      conflictType === 'existsAndRunning'
        ? 'Replace it with this one? The running copy is brought to the front and this one closes.'
        : 'Replace it with this one? The copy there is moved to the Bin; your data is not changed.',
    buttons: ['Replace', 'Keep the one there'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  }
}

/**
 * On an installed Mac copy outside /Applications, offers to move it there.
 * Answers what it did; only 'moved' means the app is quitting to relaunch.
 */
export function offerMoveToApplications(deps: MoveToApplicationsDeps): MoveOutcome {
  if (deps.platform !== 'darwin') return 'not-mac'
  if (!deps.installed) return 'from-source'
  if (deps.app.isInApplicationsFolder()) return 'in-applications'
  if (deps.ask(MOVE_QUESTION) !== 0) {
    deps.log?.info('Not moved to Applications: the person chose Not now.')
    return 'not-now'
  }
  try {
    const moved = deps.app.moveToApplicationsFolder({
      conflictHandler: (conflictType) => deps.ask(replaceQuestion(conflictType)) === 0
    })
    deps.log?.info(moved ? 'Moved to Applications; relaunching from there.' : 'Not moved to Applications.')
    return moved ? 'moved' : 'not-moved'
  } catch (err) {
    deps.log?.warn('Could not move AETERNA CRM to Applications.', err)
    return 'failed'
  }
}

/** The file in userData that keeps the stamp of the build that last started. */
export const LAST_BUILD_FILE = 'last-build.json'

/** A build's stamp: its version and its program file's modified time, which a new build changes. */
export function buildStamp(version: string, programMtimeMs: number): string {
  return `${version}+${Math.round(programMtimeMs)}`
}

/** The note shown on the first start of a new build. */
export const NEW_BUILD_NOTE: MacStartBox = {
  type: 'info',
  title: PRODUCT,
  message: 'This is a new build of AETERNA CRM: macOS will ask again',
  detail:
    'macOS is about to ask whether AETERNA CRM may use “AETERNA CRM Safe Storage” in your keychain. ' +
    'Enter your Mac’s password and choose Always Allow. If you choose Deny, your data stays locked until you use the recovery sheet. ' +
    'macOS may also ask again about notifications and about the folders AETERNA CRM uses. ' +
    'This happens after every update, because this copy of AETERNA CRM is not signed with an Apple Developer ID.',
  buttons: ['OK'],
  defaultId: 0,
  noLink: true
}

/** The file system noteNewBuild uses: node:fs, or a stand-in in tests. */
export interface BuildNoteFs {
  mtimeMs(path: string): number
  read(path: string): string
  write(path: string, text: string): void
}

const nodeFs: BuildNoteFs = {
  mtimeMs: (path) => statSync(path).mtimeMs,
  read: (path) => readFileSync(path, 'utf8'),
  write: (path, text) => writeFileSync(path, text, 'utf8')
}

export interface BuildNoteDeps {
  platform: string
  installed: boolean
  /** app.getVersion() */
  version: string
  /** The program file (process.execPath). */
  programFile: string
  /** app.getPath('userData') */
  userData: string
  ask(box: MacStartBox): number
  log?: { info(message: string): void; warn(message: string, err?: unknown): void }
  fs?: BuildNoteFs
}

/** What noteNewBuild did. */
export type BuildNoteOutcome = 'not-mac' | 'from-source' | 'same-build' | 'noted'

/** The stamp kept in last-build.json, or null when there is none or it can't be read. */
function lastStamp(fs: BuildNoteFs, file: string): string | null {
  try {
    const kept = JSON.parse(fs.read(file)) as { stamp?: unknown }
    return typeof kept.stamp === 'string' ? kept.stamp : null
  } catch {
    return null
  }
}

/**
 * On an installed Mac copy whose build differs from the one that last started, shows NEW_BUILD_NOTE,
 * then keeps this build's stamp. Call it before start-up first touches the key.
 */
export function noteNewBuild(deps: BuildNoteDeps): BuildNoteOutcome {
  if (deps.platform !== 'darwin') return 'not-mac'
  if (!deps.installed) return 'from-source'
  const fs = deps.fs ?? nodeFs
  let stamp: string
  try {
    stamp = buildStamp(deps.version, fs.mtimeMs(deps.programFile))
  } catch (err) {
    // Without the program file's time the build can't be told apart: the version alone stands for it.
    deps.log?.warn('Could not read the program file’s time for the build stamp.', err)
    stamp = buildStamp(deps.version, 0)
  }
  const file = join(deps.userData, LAST_BUILD_FILE)
  if (lastStamp(fs, file) === stamp) return 'same-build'
  deps.ask(NEW_BUILD_NOTE)
  try {
    fs.write(file, JSON.stringify({ stamp }) + '\n')
    deps.log?.info(`A new build started (${stamp}); the note was shown.`)
  } catch (err) {
    deps.log?.warn('Could not keep the build stamp; the note shows again at the next start.', err)
  }
  return 'noted'
}
