/**
 * AETERNA Licence Desk: the vendor's licence tool in a window
 * (docs/04_TRD.md §12.9). For Bitopi only; it never ships inside AETERNA CRM
 * and shares no folder with it.
 *
 * This file is the Electron side and nothing more: one hardened window, the
 * licensing folder, and the handlers of contract.ts's channels, each of which
 * hands its work to service.ts. A passphrase arrives with one request, goes
 * to the service for that call and is held in no variable here.
 *
 *   the licensing folder   LICENCE_HOME, else the folder last chosen in the
 *                          window, else ~/.aeterna-licensing (the commands'
 *                          own folder, so both share one register)
 *   the Desk's own data    one settings file holding that path, in the Desk's
 *                          own user-data folder (LICENCE_DESK_DATA moves it,
 *                          for the end-to-end run)
 *   the page               served from aeterna-desk://desk/ (page.ts), never
 *                          file://: a packed Desk has the file-protocol
 *                          switch off, as the app has
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain, protocol, screen, session, shell, type IpcMainInvokeEvent } from 'electron'
import { todayInLondon } from '../../src/shared/domain/dates'
import { CHANNELS, type DeskStatus, type LicenceList, type RunRequest, type RunResult } from './contract'
import { DESK_CONTENT_SECURITY_POLICY, DESK_PAGE_URL, DESK_SCHEME, answerFor, isDeskPage, pageFiles } from './page'
import { deskStatus, licenceRows, runAction, saveTrustFile } from './service'

const NAME = 'AETERNA Licence Desk'
const SETTINGS_FILE = 'licence-desk.json'
/** The longest text the window may put on the clipboard: an HMRC block's message is a few thousand characters. */
const MAX_COPY = 20_000
/** The page's size as the window opens: wide enough for the list of licences with every row's buttons in view. */
const OPENS_AT = { width: 1320, height: 800 }
/** The least size the window can be dragged to. Below the opening width the list scrolls sideways. */
const AT_LEAST = { width: 900, height: 600 }

// Its own name and data folder, set before anything reads them: run from source, Electron would otherwise use the app's.
app.setName(NAME)
app.setPath('userData', process.env.LICENCE_DESK_DATA ? resolve(process.env.LICENCE_DESK_DATA) : join(app.getPath('appData'), NAME))
// British dates in the page's own date box (day, month, year), whatever the system's language: the app's and the tool's are.
app.commandLine.appendSwitch('lang', 'en-GB')
// The page's scheme (page.ts). Its privileges can only be set before the app is ready: standard, so the page has an
// origin and 'self' in its policy means that origin; secure, as a page of the Desk's own files is.
protocol.registerSchemesAsPrivileged([{ scheme: DESK_SCHEME, privileges: { standard: true, secure: true } }])

/** electron-vite dev's server, for a Desk run from source with one; a packed Desk never reads it. */
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL

let win: BrowserWindow | null = null

const settingsPath = (): string => join(app.getPath('userData'), SETTINGS_FILE)

/** The folder last chosen in the window, if the settings file names one. */
function chosenFolder(): string | null {
  try {
    const saved = JSON.parse(readFileSync(settingsPath(), 'utf8')) as { home?: unknown }
    return typeof saved.home === 'string' && saved.home ? saved.home : null
  } catch {
    return null
  }
}

let home = resolve(process.env.LICENCE_HOME || chosenFolder() || join(homedir(), '.aeterna-licensing'))

function rememberFolder(folder: string): void {
  home = resolve(folder)
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(settingsPath(), `${JSON.stringify({ home }, null, 2)}\n`)
}

/** The packed Desk's own version; run from source there is no package of the Desk's to read one from. */
const version = (): string => (app.isPackaged ? app.getVersion() : 'from source')

const status = (): DeskStatus => deskStatus(home, version())

/** Registers a channel that answers only the Desk's own window, showing the Desk's own page. */
function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const frame = event.senderFrame
    if (!win || !frame || frame !== win.webContents.mainFrame || !(devUrl ? frame.url.startsWith(devUrl) : isDeskPage(frame.url))) {
      throw new Error('Not the Licence Desk’s window.')
    }
    return fn(...(args as A))
  })
}

/** Answers the Desk's scheme with the page's own files, each with the page's policy; anything else is a 404. */
function servePage(): void {
  const files = pageFiles(join(__dirname, '../renderer'))
  protocol.handle(DESK_SCHEME, (request) => {
    const answer = answerFor(files, request.url)
    const body = typeof answer.body === 'string' ? answer.body : new Uint8Array(answer.body)
    return new Response(body, {
      status: answer.status,
      headers: { 'content-type': answer.type, 'content-security-policy': DESK_CONTENT_SECURITY_POLICY, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
    })
  })
}

function registerHandlers(): void {
  handle(CHANNELS.status, status)
  handle(CHANNELS.licences, (): LicenceList => licenceRows(home, todayInLondon(new Date())))
  handle(CHANNELS.run, (request: RunRequest): Promise<RunResult> => runAction(home, request))
  handle(CHANNELS.chooseFolder, async (): Promise<DeskStatus | null> => {
    if (!win) return null
    const picked = await dialog.showOpenDialog(win, { title: 'Choose the licensing folder', defaultPath: home, properties: ['openDirectory', 'createDirectory'] })
    if (picked.canceled || !picked.filePaths[0]) return null
    rememberFolder(picked.filePaths[0])
    return status()
  })
  handle(CHANNELS.saveTrustFile, async (): Promise<RunResult | null> => {
    if (!win) return null
    const picked = await dialog.showSaveDialog(win, { title: 'Save the trust file', defaultPath: 'public-keys.ts', filters: [{ name: 'TypeScript', extensions: ['ts'] }] })
    return picked.canceled || !picked.filePath ? null : saveTrustFile(home, picked.filePath)
  })
  handle(CHANNELS.copy, (text: unknown): void => {
    if (typeof text === 'string') clipboard.writeText(text.slice(0, MAX_COPY))
  })
  handle(CHANNELS.openFolder, async (): Promise<void> => {
    if (existsSync(home)) await shell.openPath(home)
  })
}

function createWindow(): void {
  // Never larger than the screen has room for: a small laptop gets a smaller window, not one that runs off its edge.
  const room = screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.max(AT_LEAST.width, Math.min(OPENS_AT.width, room.width)),
    height: Math.max(AT_LEAST.height, Math.min(OPENS_AT.height, room.height)),
    // The sizes are the page's own, so the frame's edges and title bar take nothing from it.
    useContentSize: true,
    minWidth: AT_LEAST.width,
    minHeight: AT_LEAST.height,
    show: false,
    title: NAME,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  })
  const contents = win.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-attach-webview', (event) => event.preventDefault())
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => {
    win = null
  })
  // electron-vite dev serves the page; a built Desk loads its own, from its own scheme.
  void win.loadURL(devUrl ?? DESK_PAGE_URL)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(() => {
    // The page asks for nothing: no camera, no notifications, no downloads.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    // A Mac needs its menu for Quit and for copy and paste by keyboard; elsewhere the Desk has no menu bar.
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)
    servePage()
    registerHandlers()
    createWindow()
  })
}
