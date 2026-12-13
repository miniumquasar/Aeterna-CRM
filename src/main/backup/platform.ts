/**
 * What the backup domain needs from Electron — the system's file dialogs,
 * Explorer, desktop notifications, drawing and printing the recovery sheet,
 * and restarting — behind one interface, so the rest of the domain runs
 * (and is tested) under plain Node. The default loads Electron only when a
 * call needs it; tests install their own with setBackupPlatform().
 *
 * The recovery sheet is drawn in a hidden window of its own: sandboxed, no
 * preload, scripts off, the page passed as a data: address. Its errors are
 * replaced with a plain sentence before they go anywhere, because an
 * Electron error naming the address would carry the key into a log.
 *
 * On a Mac (P9.72n; OD-142, M-096, M-120, M-025) the open and save panels
 * may not show the title (the catalogue's M-096, at medium confidence; P9.69
 * line (44) checks it on the Mac), so each dialog gets a message line saying
 * what is chosen, which Electron shows on macOS only (OpenDialogOptions and
 * SaveDialogOptions' message, @platform darwin). A dialog comes down as a
 * sheet only when the main window is open; without it the dialog has no
 * parent, and gets the same line (P9.72u). And a file about to be saved in a
 * folder a sync program keeps (syncFolderOf, app/sync-folders.ts) gets a
 * warning that a copy leaves the Mac, with the choice of another place. On
 * Windows the dialogs are as they were: no message line, and no warning.
 */
import type * as ElectronApi from 'electron'
import { PRODUCT_NAME } from '@shared/product'
import { takeOpenedBackup } from '../app/app-links'
import { syncFolderOf, type SyncFolderCheck } from '../app/sync-folders'

export interface SaveDialog {
  title: string
  defaultPath: string
  filters: Array<{ name: string; extensions: string[] }>
}

export interface BackupPlatform {
  /** A folder for backups, or null when the person cancelled. */
  chooseFolder(title: string): Promise<string | null>
  /**
   * A backup file to restore, or null when cancelled. On a Mac a backup file opened from Finder in the last ten
   * minutes is taken instead of showing the dialog, once (app-links.ts's takeOpenedBackup, P9.72g).
   */
  chooseBackupFile(): Promise<string | null>
  /** Where to save a file, or null when cancelled. */
  chooseSavePath(o: SaveDialog): Promise<string | null>
  /** Opens a folder in Explorer; resolves '' when it opened, otherwise why not. */
  openPath(path: string): Promise<string>
  /** Draws an HTML page as an A4 PDF. */
  renderPdf(html: string): Promise<Buffer>
  /** Prints an HTML page through the system's print dialog; false when the person cancelled. */
  printHtml(html: string): Promise<boolean>
  /** A desktop notification, when the system can show one. */
  notify(title: string, body: string): void
  /** Restarts the app (after a restore is prepared). */
  relaunch(): void
}

export class SheetDrawingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SheetDrawingError'
  }
}

type ElectronModule = typeof ElectronApi

async function electron(): Promise<ElectronModule> {
  return import('electron')
}

async function parentWindow(): Promise<Electron.BrowserWindow | null> {
  const { getMainWindow } = await import('../app/window')
  return getMainWindow()
}

/**
 * A message line saying what is chosen, for a Mac's open or save panel, which may not show the title (M-096);
 * Electron shows it on macOS only, and each dialog gets it whether or not it is a sheet. Nothing elsewhere (P9.72n, P9.72u).
 */
function macMessage(message: string): { message?: string } {
  return process.platform === 'darwin' ? { message } : {}
}

/**
 * The warning shown on a Mac before a file is saved in a folder a sync program keeps. A Mac's Desktop and
 * Documents always count, as iCloud Drive keeps them when its "Desktop & Documents Folders" is on, which the app
 * can't see: there the warning says "may".
 */
export function syncedSaveWarning(found: Extract<SyncFolderCheck, { recognised: true }>): Electron.MessageBoxOptions {
  const sure = !(found.program === 'iCloud Drive' && found.by === 'name' && /\/(Desktop|Documents)$/i.test(found.root))
  const why = sure
    ? `${found.program} keeps this folder, so a copy of the file leaves this Mac for its servers.`
    : 'If iCloud Drive’s “Desktop & Documents Folders” is on, a copy of the file leaves this Mac for Apple’s servers. Whether it is on can’t be seen from here.'
  return {
    type: 'warning',
    message: sure ? 'A copy of this file will leave this Mac' : 'A copy of this file may leave this Mac',
    detail: `${why} Save it here only if that is wanted; otherwise choose a folder on this Mac that no sync program keeps.`,
    buttons: ['Save here', 'Choose another place'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
}

/** A hidden, script-free window holding `html`; always destroyed by `use`'s end. */
async function withSheetWindow<T>(html: string, use: (wc: Electron.WebContents) => Promise<T>): Promise<T> {
  const { BrowserWindow } = await electron()
  const win = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true, devTools: false, spellcheck: false }
  })
  try {
    try {
      await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`)
    } catch {
      throw new SheetDrawingError('The recovery sheet couldn’t be drawn.')
    }
    return await use(win.webContents)
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

export const electronPlatform: BackupPlatform = {
  async chooseFolder(title) {
    const { dialog } = await electron()
    const parent = await parentWindow()
    const options: Electron.OpenDialogOptions = { title, ...macMessage(title), buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] }
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async chooseBackupFile() {
    // On a Mac, the backup file just opened from Finder, if it is fresh; it is forgotten as it is taken (P9.72g).
    const opened = takeOpenedBackup()
    if (opened) return opened.path
    const { dialog } = await electron()
    const parent = await parentWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Choose the backup to restore',
      ...macMessage(`Choose the ${PRODUCT_NAME} backup (a .aeterna file) to restore.`),
      buttonLabel: 'Choose backup',
      properties: ['openFile'],
      filters: [{ name: `${PRODUCT_NAME} backups`, extensions: ['aeterna'] }]
    }
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async chooseSavePath(o) {
    const { dialog } = await electron()
    const parent = await parentWindow()
    const options: Electron.SaveDialogOptions = { title: o.title, ...macMessage(o.title), defaultPath: o.defaultPath, filters: o.filters }
    for (;;) {
      const r = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
      if (r.canceled || !r.filePath) return null
      if (process.platform !== 'darwin') return r.filePath
      // On a Mac, a folder a sync program keeps is named before anything is written there (P9.72n, M-025).
      const found = syncFolderOf(r.filePath)
      if (!found.recognised) return r.filePath
      const box = syncedSaveWarning(found)
      const answer = parent ? await dialog.showMessageBox(parent, box) : await dialog.showMessageBox(box)
      if (answer.response === 0) return r.filePath
    }
  },
  async openPath(path) {
    const { shell } = await electron()
    return shell.openPath(path)
  },
  async renderPdf(html) {
    return withSheetWindow(html, async (wc) => {
      try {
        return await wc.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } })
      } catch {
        throw new SheetDrawingError('The recovery sheet couldn’t be made into a PDF.')
      }
    })
  },
  async printHtml(html) {
    return withSheetWindow(
      html,
      (wc) =>
        new Promise<boolean>((resolve, reject) => {
          wc.print({ silent: false, printBackground: true }, (success, reason) => {
            if (success) resolve(true)
            else if (/cancel/i.test(reason ?? '')) resolve(false)
            else reject(new SheetDrawingError('The recovery sheet couldn’t be printed. Check the printer is on and connected, or save the sheet as a PDF and print that.'))
          })
        })
    )
  },
  notify(title, body) {
    void electron()
      .then(({ Notification }) => {
        if (Notification.isSupported()) new Notification({ title, body }).show()
      })
      .catch(() => undefined)
  },
  relaunch() {
    void electron().then(({ app }) => {
      app.relaunch()
      app.quit()
    })
  }
}

let current: BackupPlatform = electronPlatform

export function setBackupPlatform(next: BackupPlatform | null): void {
  current = next ?? electronPlatform
}

export function backupPlatform(): BackupPlatform {
  return current
}
