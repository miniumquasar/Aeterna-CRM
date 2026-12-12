/**
 * What start-up does on a Mac alone, before the data folder is opened
 * (block 9I, OD-142). Electron is never imported here: index.ts passes the
 * parts of `app` and `dialog` it needs, so the tests run under plain Node.
 *
 * offerMoveToApplications (P9.72, the catalogue's M-185): an installed Mac
 * copy started from anywhere but /Applications (the disk image, Downloads)
 * asks once at each start whether to move itself there: 'Move to
 * Applications' or 'Not now'. Move calls app.moveToApplicationsFolder, which
 * quits and relaunches the app from /Applications when it succeeds. When a
 * copy of the same name is already there and not running ('exists'), the app
 * asks before replacing it; when that copy is running ('existsAndRunning'),
 * Electron replaces nothing: the running copy comes to the front and this one
 * quits (electron.d.ts, moveToApplicationsFolder), so the app asks whether to
 * switch to it (P9.72o). A run from source never asks, and off a Mac nothing
 * is shown.
 *
 * noteNewBuild (P9.72a, the catalogue's M-188): the first start of each new
 * build on a Mac, before start-up first touches the key, tells the person
 * that macOS may ask again whether the app may use 'AETERNA CRM Safe
 * Storage' in the keychain (if it does, choose Always Allow; Deny keeps the
 * data locked until the recovery sheet is used), and again about
 * notifications and folders, and that it may do so after an update: the app
 * is signed ad hoc (OD-136 (c)). Which of these macOS asks again for an ad
 * hoc build is not measured here; P9.69 line (43) records it on the owner's
 * Mac, and the wording follows (P9.72o). A start with no stamp kept shows a
 * first-start note instead, with no "again": it may be a fresh install, or
 * follow a build from before P9.72a whose keychain item exists. The build is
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

/**
 * The question asked when Applications already holds a copy of the same name. Only 'exists' replaces it; for
 * 'existsAndRunning' Electron brings the running copy to the front and quits this one, so the question is
 * whether to switch to it (P9.72o).
 */
export function replaceQuestion(conflictType: 'exists' | 'existsAndRunning'): MacStartBox {
  if (conflictType === 'existsAndRunning') {
    return {
      type: 'question',
      title: PRODUCT,
      message: 'A copy of AETERNA CRM in Applications is already running.',
      detail: 'Switch to it? It comes to the front and this copy closes. Nothing is moved or replaced, and your data is not changed.',
      buttons: ['Switch to the running copy', 'Stay here'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }
  }
  return {
    type: 'warning',
    title: PRODUCT,
    message: 'The Applications folder already has a copy of AETERNA CRM.',
    detail: 'Replace it with this one? The copy there is moved to the Bin; your data is not changed.',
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
    let conflict: 'exists' | 'existsAndRunning' | null = null
    const moved = deps.app.moveToApplicationsFolder({
      conflictHandler: (conflictType) => {
        conflict = conflictType
        return deps.ask(replaceQuestion(conflictType)) === 0
      }
    })
    // 'moved' also covers switching to a copy already running: either way this copy is quitting.
    if (!moved) deps.log?.info('Not moved to Applications.')
    else if (conflict === 'existsAndRunning') deps.log?.info('Switched to the copy already running in Applications; this one quits.')
    else deps.log?.info('Moved to Applications; relaunching from there.')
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

/** What to do if macOS asks about the keychain item, in both notes. */
const KEYCHAIN_ANSWER =
  'If it does, enter your Mac’s password and choose Always Allow. If you choose Deny, your data stays locked until you use the recovery sheet. '

/** The note shown on the first start of a build that differs from the one that last started. */
export const NEW_BUILD_NOTE: MacStartBox = {
  type: 'info',
  title: PRODUCT,
  message: 'This is a new build of AETERNA CRM: macOS may ask again',
  detail:
    'macOS may ask again whether AETERNA CRM may use “AETERNA CRM Safe Storage” in your keychain. ' +
    KEYCHAIN_ANSWER +
    'macOS may also ask again about notifications and about the folders AETERNA CRM uses. ' +
    'It may ask after an update, because this copy of AETERNA CRM is not signed with an Apple Developer ID.',
  buttons: ['OK'],
  defaultId: 0,
  noLink: true
}

/** The note shown on a start with no stamp kept: a fresh install, or a build from before P9.72a (P9.72o). */
export const FIRST_START_NOTE: MacStartBox = {
  type: 'info',
  title: PRODUCT,
  message: 'macOS may ask about AETERNA CRM’s keychain item',
  detail:
    'macOS may ask whether AETERNA CRM may use “AETERNA CRM Safe Storage” in your keychain. ' +
    KEYCHAIN_ANSWER +
    'It may ask again after an update, because this copy of AETERNA CRM is not signed with an Apple Developer ID.',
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

/** What noteNewBuild did: 'first-start' when no stamp was kept, 'noted' when a different one was. */
export type BuildNoteOutcome = 'not-mac' | 'from-source' | 'same-build' | 'first-start' | 'noted'

/**
 * The stamp kept in last-build.json: null when the file can't be read (none kept), '' when it was read but holds
 * no stamp, which counts as another build.
 */
function lastStamp(fs: BuildNoteFs, file: string): string | null {
  let text: string
  try {
    text = fs.read(file)
  } catch {
    return null
  }
  try {
    const kept = JSON.parse(text) as { stamp?: unknown }
    return typeof kept.stamp === 'string' ? kept.stamp : ''
  } catch {
    return ''
  }
}

/**
 * On an installed Mac copy whose build differs from the one that last started, shows NEW_BUILD_NOTE, or
 * FIRST_START_NOTE when no stamp was kept, then keeps this build's stamp. Call it before start-up first
 * touches the key.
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
  const kept = lastStamp(fs, file)
  if (kept === stamp) return 'same-build'
  const first = kept === null
  deps.ask(first ? FIRST_START_NOTE : NEW_BUILD_NOTE)
  try {
    fs.write(file, JSON.stringify({ stamp }) + '\n')
    deps.log?.info(first ? `A first start of this build (${stamp}); the note was shown.` : `A new build started (${stamp}); the note was shown.`)
  } catch (err) {
    deps.log?.warn('Could not keep the build stamp; the note shows again at the next start.', err)
  }
  return first ? 'first-start' : 'noted'
}
