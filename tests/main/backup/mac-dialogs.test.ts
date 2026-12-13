/**
 * The backup domain's file dialogs on a Mac (P9.72n; OD-142, M-096, M-120, M-025): a message line in each
 * dialog, and a warning before a file is saved in a folder a sync program keeps. On Windows the options are
 * exactly as before, and no warning is shown.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { electronPlatform, syncedSaveWarning } from '../../../src/main/backup/platform'
import { syncFolderOf } from '../../../src/main/app/sync-folders'
import { PRODUCT_NAME } from '@shared/product'

/** Electron's dialogs as the platform sees them: each call is recorded, and answers are queued. */
const seen = vi.hoisted(() => ({
  open: [] as unknown[],
  save: [] as unknown[],
  box: [] as unknown[],
  saveAnswers: [] as Array<{ canceled: boolean; filePath?: string }>,
  boxAnswers: [] as number[]
}))
vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: async (options: unknown) => {
      seen.open.push(options)
      return { canceled: false, filePaths: ['/chosen/folder'] }
    },
    showSaveDialog: async (options: unknown) => {
      seen.save.push(options)
      return seen.saveAnswers.shift() ?? { canceled: true }
    },
    showMessageBox: async (options: unknown) => {
      seen.box.push(options)
      return { response: seen.boxAnswers.shift() ?? 1, checkboxChecked: false }
    }
  }
}))
vi.mock('../../../src/main/app/window', () => ({ getMainWindow: () => null }))

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
function asPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
}

const SAVE = { title: 'Save the recovery sheet', defaultPath: 'Recovery sheet.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] }
const DROPBOX_FILE = join(homedir(), 'Library', 'CloudStorage', 'Dropbox-Office', 'Recovery sheet.pdf')
/**
 * A file in Dropbox under the home folder, which syncFolderOf knows on every platform. The win32 tests save here,
 * not to DROPBOX_FILE, whose CloudStorage layout only a Mac's recogniser knows: on win32 that path isn't a synced
 * folder at all, so a test saving there would pass with or without chooseSavePath's darwin gate (P9.72t).
 */
const WINDOWS_DROPBOX_FILE = join(homedir(), 'Dropbox', 'Recovery sheet.pdf')
const DOCUMENTS_FILE = join(homedir(), 'Documents', 'Recovery sheet.pdf')
let plainFolder: string

beforeEach(() => {
  seen.open = []
  seen.save = []
  seen.box = []
  seen.saveAnswers = []
  seen.boxAnswers = []
  plainFolder = mkdtempSync(join(tmpdir(), 'aeterna-mac-dialogs-'))
})
afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
  rmSync(plainFolder, { recursive: true, force: true })
})

describe('the dialogs on Windows (P9.72n: unchanged)', () => {
  it('builds exactly the options it built before, with no message line', async () => {
    asPlatform('win32')
    expect(syncFolderOf(WINDOWS_DROPBOX_FILE).recognised).toBe(true)
    await electronPlatform.chooseFolder('Choose a folder for backups, ideally on another drive')
    await electronPlatform.chooseBackupFile()
    seen.saveAnswers.push({ canceled: false, filePath: WINDOWS_DROPBOX_FILE })
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(WINDOWS_DROPBOX_FILE)
    expect(seen.open).toEqual([
      { title: 'Choose a folder for backups, ideally on another drive', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] },
      { title: 'Choose the backup to restore', buttonLabel: 'Choose backup', properties: ['openFile'], filters: [{ name: `${PRODUCT_NAME} backups`, extensions: ['aeterna'] }] }
    ])
    expect(seen.save).toEqual([{ title: SAVE.title, defaultPath: SAVE.defaultPath, filters: SAVE.filters }])
  })

  it('shows no warning for a folder a sync program keeps, and a cancelled save is still null', async () => {
    asPlatform('win32')
    expect(syncFolderOf(WINDOWS_DROPBOX_FILE).recognised).toBe(true)
    seen.saveAnswers.push({ canceled: false, filePath: WINDOWS_DROPBOX_FILE }, { canceled: true })
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(WINDOWS_DROPBOX_FILE)
    expect(await electronPlatform.chooseSavePath(SAVE)).toBeNull()
    expect(seen.box).toEqual([])
  })
})

describe('the dialogs on a Mac (P9.72n)', () => {
  it('gives each dialog a message line saying what is chosen, as a sheet shows no title', async () => {
    asPlatform('darwin')
    await electronPlatform.chooseFolder('Choose a folder for backups, ideally on another drive')
    await electronPlatform.chooseBackupFile()
    seen.saveAnswers.push({ canceled: false, filePath: join(plainFolder, 'Recovery sheet.pdf') })
    await electronPlatform.chooseSavePath(SAVE)
    expect(seen.open).toEqual([
      expect.objectContaining({ title: 'Choose a folder for backups, ideally on another drive', message: 'Choose a folder for backups, ideally on another drive' }),
      expect.objectContaining({ title: 'Choose the backup to restore', message: `Choose the ${PRODUCT_NAME} backup (a .aeterna file) to restore.` })
    ])
    expect(seen.save).toEqual([{ title: SAVE.title, message: SAVE.title, defaultPath: SAVE.defaultPath, filters: SAVE.filters }])
  })

  it('saves where it was asked, with no warning, in a folder no sync program keeps', async () => {
    asPlatform('darwin')
    const path = join(plainFolder, 'Recovery sheet.pdf')
    seen.saveAnswers.push({ canceled: false, filePath: path })
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(path)
    expect(seen.box).toEqual([])
  })

  it('warns before saving in a folder a sync program keeps, and saves there when the person says so', async () => {
    asPlatform('darwin')
    seen.saveAnswers.push({ canceled: false, filePath: DROPBOX_FILE })
    seen.boxAnswers.push(0)
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(DROPBOX_FILE)
    expect(seen.box).toHaveLength(1)
    expect(seen.box[0]).toMatchObject({
      type: 'warning',
      message: 'A copy of this file will leave this Mac',
      buttons: ['Save here', 'Choose another place'],
      cancelId: 1
    })
    expect((seen.box[0] as { detail: string }).detail).toContain('Dropbox keeps this folder')
  })

  it('opens the save dialog again when the person chooses another place, and takes what they choose', async () => {
    asPlatform('darwin')
    const elsewhere = join(plainFolder, 'Recovery sheet.pdf')
    seen.saveAnswers.push({ canceled: false, filePath: DROPBOX_FILE }, { canceled: false, filePath: elsewhere })
    seen.boxAnswers.push(1)
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(elsewhere)
    expect(seen.save).toHaveLength(2)
    expect(seen.box).toHaveLength(1)
  })

  it('is cancelled when the person chooses another place and then cancels', async () => {
    asPlatform('darwin')
    seen.saveAnswers.push({ canceled: false, filePath: DROPBOX_FILE }, { canceled: true })
    seen.boxAnswers.push(1)
    expect(await electronPlatform.chooseSavePath(SAVE)).toBeNull()
  })

  it('says "may" for Desktop and Documents, which iCloud Drive keeps only when its setting is on', async () => {
    asPlatform('darwin')
    seen.saveAnswers.push({ canceled: false, filePath: DOCUMENTS_FILE })
    seen.boxAnswers.push(0)
    expect(await electronPlatform.chooseSavePath(SAVE)).toBe(DOCUMENTS_FILE)
    expect(seen.box[0]).toMatchObject({ message: 'A copy of this file may leave this Mac' })
    expect((seen.box[0] as { detail: string }).detail).toContain('Desktop & Documents Folders')
  })
})

describe('syncedSaveWarning (P9.72n)', () => {
  it('is sure for iCloud Drive’s own folder', () => {
    const box = syncedSaveWarning({ recognised: true, program: 'iCloud Drive', root: '/Users/x/Library/Mobile Documents', realPath: '/Users/x/Library/Mobile Documents/a.pdf', by: 'name' })
    expect(box.message).toBe('A copy of this file will leave this Mac')
    expect(box.detail).toContain('iCloud Drive keeps this folder')
  })
})
