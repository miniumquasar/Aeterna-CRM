/**
 * The one place the import domain touches Electron's dialogs: choosing the
 * workbook. Saving the report and opening folders go through the backup
 * domain's platform (backupPlatform()). Tests swap this for a fake with
 * setImportPlatform().
 */
import { PRODUCT_NAME } from '@shared/product'
import { installedCopy } from '../app/runtime'

export interface ImportPlatform {
  /** The workbook to import, or null when the person cancelled. */
  chooseWorkbook(): Promise<string | null>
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
    const options: Electron.OpenDialogOptions = {
      title: `Choose the master workbook to import into ${PRODUCT_NAME}`,
      buttonLabel: 'Choose workbook',
      properties: ['openFile'],
      filters: [
        { name: 'Excel workbooks', extensions: ['xlsx'] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  }
}

let current: ImportPlatform | null = null

export function setImportPlatform(next: ImportPlatform | null): void {
  current = next
}

export function importPlatform(): ImportPlatform {
  return current ?? electronImportPlatform
}
