/**
 * What the comms domain needs from Electron and the network — the file
 * dialog for adding documents, Explorer, the mail app and WhatsApp (through
 * the app's allow-list of places it may open), the browser for the
 * Microsoft 365 sign-in, the clipboard and Chromium's network stack — behind
 * one interface, so the rest of the domain runs (and is tested) under plain
 * Node. The default loads Electron only when a call needs it; tests install
 * their own with setCommsPlatform().
 */
import type * as ElectronApi from 'electron'
import { isAllowedExternalUrl } from '../../app/external-links'
import { backupPlatform } from '../../backup/platform'
import type { FetchLike } from '../../email/microsoft'

type ElectronModule = typeof ElectronApi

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
}

async function electron(): Promise<ElectronModule> {
  return import('electron')
}

const MICROSOFT_SIGN_IN = /^https:\/\/login\.microsoftonline\.com\//i

export const electronCommsPlatform: CommsPlatform = {
  async chooseDocuments(title) {
    const { dialog } = await electron()
    const { getMainWindow } = await import('../../app/window')
    const parent = getMainWindow()
    const options: Electron.OpenDialogOptions = { title, buttonLabel: 'Add to the client’s documents', properties: ['openFile', 'multiSelections'] }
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

let current: CommsPlatform = electronCommsPlatform

export function setCommsPlatform(next: CommsPlatform | null): void {
  current = next ?? electronCommsPlatform
}

export function commsPlatform(): CommsPlatform {
  return current
}
