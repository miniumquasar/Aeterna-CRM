/**
 * The one place the import domain touches Electron's dialogs: choosing the
 * workbook. Saving the report and opening folders go through the backup
 * domain's platform (backupPlatform()). Tests swap this for a fake with
 * setImportPlatform().
 *
 * On a Mac (P9.75b, M-111) the open window says what to choose, and two
 * files a Mac offers beside a workbook are refused with a plain sentence:
 * Excel's lock file ('~$' and the workbook's name, left while it is open)
 * and a Numbers file. Windows' window and choice are as before.
 */
import { basename } from 'node:path'
import { PRODUCT_NAME } from '@shared/product'
import { installedCopy } from '../app/runtime'
import { invalid } from '../ipc/errors'

export interface ImportPlatform {
  /** The workbook to import, or null when the person cancelled. */
  chooseWorkbook(): Promise<string | null>
}

/** The line a Mac's open window shows above its files (P9.75b). */
export const MAC_WORKBOOK_MESSAGE = 'Choose the master workbook saved as an Excel workbook (.xlsx).'
/** Why Excel's lock file is refused on a Mac (P9.75b). */
export const LOCK_FILE_REFUSED = 'That is Excel’s lock file; choose the workbook itself.'
/** Why a Numbers file is refused on a Mac (P9.75b). */
export const NUMBERS_FILE_REFUSED = 'That is a Numbers file. Export it from Numbers as an Excel workbook first, then choose that.'

/** The open window's options; on a Mac with a line saying what to choose (P9.75b). */
export function workbookDialogOptions(platform: NodeJS.Platform = process.platform): Electron.OpenDialogOptions {
  return {
    title: `Choose the master workbook to import into ${PRODUCT_NAME}`,
    buttonLabel: 'Choose workbook',
    ...(platform === 'darwin' ? { message: MAC_WORKBOOK_MESSAGE } : {}),
    properties: ['openFile'],
    filters: [
      { name: 'Excel workbooks', extensions: ['xlsx'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
}

/** Why a chosen file can't be imported on a Mac (Excel's lock file, a Numbers file), or null. Always null off a Mac (P9.75b). */
export function macWorkbookRefusal(path: string, platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'darwin') return null
  const name = basename(path)
  if (name.startsWith('~$')) return LOCK_FILE_REFUSED
  if (name.toLowerCase().endsWith('.numbers')) return NUMBERS_FILE_REFUSED
  return null
}

export const electronImportPlatform: ImportPlatform = {
  async chooseWorkbook() {
    const { app, dialog } = await import('electron')
    // Runs from source only: the screenshot script points the dialog at a fabricated workbook.
    // Never in an installed copy, even one whose program file was renamed (04_TRD.md §9.13).
    const scripted = process.env.AETERNA_IMPORT_WORKBOOK
    if (scripted && !installedCopy(app)) return scripted
    const { getMainWindow } = await import('../app/window')
    const parent = getMainWindow()
    const options = workbookDialogOptions()
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    const chosen = r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    const refusal = chosen ? macWorkbookRefusal(chosen) : null
    if (refusal) throw invalid(refusal)
    return chosen
  }
}

let current: ImportPlatform | null = null

export function setImportPlatform(next: ImportPlatform | null): void {
  current = next
}

export function importPlatform(): ImportPlatform {
  return current ?? electronImportPlatform
}
