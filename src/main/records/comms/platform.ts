/**
 * What the comms domain needs from Electron and the network — the file
 * dialog for adding documents, Explorer, the mail app and WhatsApp (through
 * the app's allow-list of places it may open), the browser for the
 * Microsoft 365 sign-in, the clipboard and Chromium's network stack — behind
 * one interface, so the rest of the domain runs (and is tested) under plain
 * Node. The default loads Electron only when a call needs it; tests install
 * their own with setCommsPlatform().
 *
 * On a Mac (block 9I, OD-142) it also reads what the clipboard holds to file
 * as a document (P9.73a), chooses the scan inbox folder and moves a filed
 * scan to the Bin (P9.73c). Those members are absent on every other platform,
 * so Windows' platform is the object it always was (electronCommsPlatformFor).
 * A Mac's also brings the app back in front of the browser once a Microsoft
 * sign-in finishes there (bringToFront, P9.71i).
 * On a Mac its dialogs also carry the title as their message line
 * (OpenDialogOptions' message, which electron.d.ts gives as macOS-only;
 * whether a Mac's open panel shows the title itself is checked on the Mac,
 * P9.69); Windows' options are today's (addDocumentsDialog).
 */
import { fileURLToPath } from 'node:url'
import type * as ElectronApi from 'electron'
import { isAllowedExternalUrl } from '../../app/external-links'
import { backupPlatform } from '../../backup/platform'
import type { FetchLike } from '../../email/microsoft'

type ElectronModule = typeof ElectronApi

/** What the clipboard holds to file as a document: a file copied in Finder, a picture as PNG, or nothing that can be. */
export type ClipboardItem = { kind: 'file'; path: string } | { kind: 'image'; png: Buffer } | { kind: 'none' }

export interface CommsPlatform {
  /** Files to copy in, or null when the person cancelled. */
  chooseDocuments(title: string): Promise<string[] | null>
  /** Opens a file or folder with its own app; resolves '' when it opened, otherwise why not. */
  openPath(path: string): Promise<string>
  /** Shows a file selected in Explorer. */
  showInFolder(path: string): Promise<void>
  /** Hands a mailto: or https://wa.me/ link to the operating system. */
  openExternal(url: string): Promise<void>
  /** Opens Microsoft's sign-in page in the PC's browser. */
  openBrowser(url: string): Promise<void>
  copyToClipboard(text: string): void
  /** Chromium's network stack, so the PC's proxy settings apply. */
  fetch: FetchLike
  /**
   * A Mac only (P9.73a): what the clipboard holds to file as a document, read
   * here in the main process (a screen never sends it): a file copied in
   * Finder, by its public.file-url, or a picture, as PNG. Absent elsewhere.
   */
  readClipboardItem?(): Promise<ClipboardItem>
  /** A Mac only (P9.73c): a folder the person chooses, or null when they cancelled. Absent elsewhere. */
  chooseFolder?(title: string): Promise<string | null>
  /** A Mac only (P9.73c): moves a file to the Bin. Absent elsewhere. */
  trashItem?(path: string): Promise<void>
  /** A Mac only (P9.71i): brings the app and its window in front of the browser. Absent elsewhere. */
  bringToFront?(): Promise<void>
}

/** The add-documents dialog's options: today's everywhere, with the title as the message line a Mac's panel shows. */
export function addDocumentsDialog(title: string, platform: NodeJS.Platform): Electron.OpenDialogOptions {
  const options: Electron.OpenDialogOptions = { title, buttonLabel: 'Add to the client’s documents', properties: ['openFile', 'multiSelections'] }
  return platform === 'darwin' ? { ...options, message: title } : options
}

/** The folder chooser's options (a Mac's only): the title as its message line too. */
export function chooseFolderDialog(title: string): Electron.OpenDialogOptions {
  return { title, message: title, buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] }
}

async function electron(): Promise<ElectronModule> {
  return import('electron')
}

const MICROSOFT_SIGN_IN = /^https:\/\/login\.microsoftonline\.com\//i

/** The platform every computer has: today's, unchanged, and all of Windows'. */
const everywhere: CommsPlatform = {
  async chooseDocuments(title) {
    const { dialog } = await electron()
    const { getMainWindow } = await import('../../app/window')
    const parent = getMainWindow()
    const options = addDocumentsDialog(title, process.platform)
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths
  },
  openPath(path) {
    return backupPlatform().openPath(path)
  },
  async showInFolder(path) {
    const { shell } = await electron()
    shell.showItemInFolder(path)
  },
  async openExternal(url) {
    if (!isAllowedExternalUrl(url) || !/^(mailto:|https:\/\/wa\.me\/)/i.test(url)) throw new Error('Only the mail app and WhatsApp open from here.')
    const { shell } = await electron()
    await shell.openExternal(url)
  },
  async openBrowser(url) {
    if (!MICROSOFT_SIGN_IN.test(url) || !isAllowedExternalUrl(url)) throw new Error('Only the Microsoft sign-in page opens from here.')
    const { shell } = await electron()
    await shell.openExternal(url)
  },
  copyToClipboard(text) {
    void electron()
      .then(({ clipboard }) => clipboard.writeText(text))
      .catch(() => undefined)
  },
  fetch: async (url, init) => {
    const { net } = await electron()
    const res = await net.fetch(url, init)
    return { status: res.status, headers: { get: (name) => res.headers.get(name) }, text: () => res.text() }
  }
}

/** A file URL as a path, or null when it isn't one (anything but file:, or not a whole path). */
export function pathOfFileUrl(url: string): string | null {
  const text = url.replace(/\0+$/, '').trim()
  if (!/^file:\/\//i.test(text)) return null
  try {
    return fileURLToPath(text)
  } catch {
    return null
  }
}

/** What only a Mac adds. */
const macOnly: Pick<CommsPlatform, 'readClipboardItem' | 'chooseFolder' | 'trashItem' | 'bringToFront'> = {
  async readClipboardItem() {
    const { clipboard } = await electron()
    // A file copied in Finder: the clipboard's public.file-url (which one, when several were copied, is checked on the Mac, P9.69).
    const path = pathOfFileUrl(clipboard.readBuffer('public.file-url').toString('utf8'))
    if (path) return { kind: 'file', path }
    const image = clipboard.readImage()
    return image.isEmpty() ? { kind: 'none' } : { kind: 'image', png: image.toPNG() }
  },
  async chooseFolder(title) {
    const { dialog } = await electron()
    const { getMainWindow } = await import('../../app/window')
    const parent = getMainWindow()
    const options = chooseFolderDialog(title)
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async trashItem(path) {
    const { shell } = await electron()
    await shell.trashItem(path)
  },
  async bringToFront() {
    const { app } = await electron()
    const { getMainWindow } = await import('../../app/window')
    app.focus({ steal: true })
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}

/** Electron's platform for a computer: on a Mac, today's with the Mac's additions; everywhere else, today's object itself. */
export function electronCommsPlatformFor(platform: NodeJS.Platform): CommsPlatform {
  return platform === 'darwin' ? { ...everywhere, ...macOnly } : everywhere
}

export const electronCommsPlatform: CommsPlatform = electronCommsPlatformFor(process.platform)

let current: CommsPlatform = electronCommsPlatform

export function setCommsPlatform(next: CommsPlatform | null): void {
  current = next ?? electronCommsPlatform
}

export function commsPlatform(): CommsPlatform {
  return current
}
