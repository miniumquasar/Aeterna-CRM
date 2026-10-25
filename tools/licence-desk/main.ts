/**
 * AETERNA Licence Desk — the vendor's key generator, as a desktop app for
 * Windows and the Mac. Never shipped to firms.
 *
 * The window asks; this process does the work (service.ts) over the licensing
 * folder, with the same operations as `npm run licence -- …`.
 *
 *   no network     every request the window makes outside its own files is
 *                  refused, so nothing can leave this computer from here
 *   one window     a second start brings the first to the front: two Desks on
 *                  one register could each add a line at the same moment
 *   locking        the passphrase is dropped after a spell of no use
 *   links          only mailto: (the key's email, into the mail app) leaves
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session, shell, type MenuItemConstructorOptions } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultHome } from '../licence-generator/operations'
import { DESK_CHANNELS, type DeskChannel, type Result } from './api'
import { DeskService } from './service'

const MAILTO_LIMIT = 1900

const settingsFile = (): string => join(app.getPath('userData'), 'desk-settings.json')

function readSettings(): { home?: string } {
  try {
    return JSON.parse(readFileSync(settingsFile(), 'utf8')) as { home?: string }
  } catch {
    return {}
  }
}

function saveSettings(s: { home: string }): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2))
}

let win: BrowserWindow | null = null
let desk: DeskService
let lockTimer: NodeJS.Timeout | null = null

/** Every request from the window counts as use; after lockMinutes without one, the Desk locks. */
function touch(): void {
  if (lockTimer) clearTimeout(lockTimer)
  lockTimer = setTimeout(() => {
    if (!desk.unlocked) return
    desk.lock()
    win?.webContents.send('desk:locked')
  }, desk.lockMinutes * 60_000)
}

function mailto(to: string, subject: string, body: string): string {
  const enc = (s: string): string => encodeURIComponent(s.replace(/\r?\n/g, '\r\n'))
  const address = /^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(to.trim()) ? to.trim() : ''
  return `mailto:${address}?subject=${enc(subject)}&body=${enc(body)}`
}

type Handler = (arg: never) => Result<unknown> | Promise<Result<unknown>>

function handlers(): Record<DeskChannel, Handler> {
  return {
    'desk:status': () => desk.status(),
    'desk:choose-folder': async () => {
      const r = await dialog.showOpenDialog(win!, {
        title: 'Choose the licensing folder',
        defaultPath: desk.home,
        properties: ['openDirectory', 'createDirectory']
      })
      if (r.canceled || !r.filePaths[0]) return desk.status()
      saveSettings({ home: r.filePaths[0] })
      return desk.useFolder(r.filePaths[0])
    },
    'desk:set-up': (i: Parameters<DeskService['setUp']>[0]) => desk.setUp(i),
    'desk:unlock': (p: string) => desk.unlock(p),
    'desk:lock': () => desk.lock(),
    'desk:issue': (i: Parameters<DeskService['issue']>[0]) => desk.issue(i),
    'desk:renew': (i: Parameters<DeskService['renew']>[0]) => desk.renew(i),
    'desk:replace': (i: Parameters<DeskService['replace']>[0]) => desk.replace(i),
    'desk:withdraw': (i: Parameters<DeskService['withdraw']>[0]) => desk.withdraw(i),
    'desk:clock-reset': (i: Parameters<DeskService['clockReset']>[0]) => desk.clockReset(i),
    'desk:show': (i: Parameters<DeskService['show']>[0]) => desk.show(i),
    'desk:check': (i: Parameters<DeskService['check']>[0]) => desk.check(i),
    'desk:firms': (f: string) => desk.firms(typeof f === 'string' ? f : ''),
    'desk:due': (days: number) => desk.dueForRenewal(typeof days === 'number' ? days : 30),
    'desk:trust-file': () => desk.trustFile(),
    'desk:save-trust-file': async () => {
      const t = desk.trustFile()
      if (!t.ok) return t
      const r = await dialog.showSaveDialog(win!, {
        title: 'Save the trust file for the next release',
        defaultPath: 'public-keys.ts',
        filters: [{ name: 'TypeScript', extensions: ['ts'] }]
      })
      if (r.canceled || !r.filePath) return { ok: true, data: { path: null, signingKeys: t.data.signingKeys, withdrawn: t.data.withdrawn } }
      writeFileSync(r.filePath, t.data.text)
      return { ok: true, data: { path: r.filePath, signingKeys: t.data.signingKeys, withdrawn: t.data.withdrawn } }
    },
    'desk:copy': (t: string) => {
      clipboard.writeText(String(t ?? ''))
      return { ok: true, data: null }
    },
    'desk:email': async (i: { to: string; subject: string; body: string }) => {
      const url = mailto(String(i?.to ?? ''), String(i?.subject ?? ''), String(i?.body ?? ''))
      if (url.length > MAILTO_LIMIT) return { ok: false, error: 'The email is too long for the mail app. Copy it instead.' }
      await shell.openExternal(url)
      return { ok: true, data: null }
    }
  }
}

function menu(): void {
  const mac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    ...(mac ? [] : [{ label: '&File', submenu: [{ role: 'quit', label: 'E&xit' }] } as MenuItemConstructorOptions]),
    { role: 'editMenu' },
    {
      label: mac ? 'View' : '&View',
      submenu: [
        { role: 'resetZoom', label: 'Actual size' },
        { role: 'zoomIn', label: 'Zoom in' },
        { role: 'zoomOut', label: 'Zoom out' },
        ...(app.isPackaged ? [] : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    ...(mac ? [{ role: 'windowMenu' } as MenuItemConstructorOptions] : [])
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: 'AETERNA Licence Desk',
    autoHideMenuBar: true,
    backgroundColor: '#0b0d12',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  win.on('closed', () => {
    win = null
  })
}

// Its own name and data folder, never AETERNA CRM's: the two may run side by side on the
// vendor's computer, and each holds its own one-window lock in its own folder.
const DESK_NAME = 'AETERNA Licence Desk'
app.setName(DESK_NAME)
app.setPath('userData', join(app.getPath('appData'), DESK_NAME))

// British English throughout, dates included, whatever the computer's own language.
app.commandLine.appendSwitch('lang', 'en-GB')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  void app.whenReady().then(() => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    // Nothing leaves this computer: only the window's own files (and the dev server while developing) load.
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const local = details.url.startsWith('file:') || details.url.startsWith('devtools:') || (devUrl !== undefined && details.url.startsWith(devUrl))
      callback({ cancel: !local })
    })
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

    const settings = readSettings()
    const home = settings.home && existsSync(settings.home) ? settings.home : defaultHome()
    desk = new DeskService({ home, version: app.getVersion(), lockMinutes: 10 })

    const all = handlers()
    for (const channel of DESK_CHANNELS) {
      ipcMain.handle(channel, async (event, arg) => {
        if (event.senderFrame?.url && !/^(file:|http:\/\/localhost)/.test(event.senderFrame.url)) return { ok: false, error: 'Refused' }
        touch()
        try {
          return await all[channel](arg as never)
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      })
    }

    menu()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
