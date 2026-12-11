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
 *   const outcome = offerMoveToApplications({ platform: process.platform, installed, app, ask, log })
 *   if (outcome === 'moved') return // the app is relaunching from /Applications
 */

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
