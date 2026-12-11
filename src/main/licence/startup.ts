/**
 * Start-up step 5: the licence. Reads the licence state from every copy on
 * this PC (healing any that were deleted), starts the trial on a first run,
 * seals the latest time seen and sets the gate the IPC registry asks; then
 * hands the reminder job Electron's desktop notifications and the Paste key
 * button the clipboard. Keep the signature: src/main/index.ts calls it.
 *
 * On a Mac the licence's desktop notices follow app/mac-notify.ts the way
 * the deadline notices do (P9.76b, OD-142; M-133, M-135): silent unless
 * 'danger' (the grace reminder; P9.76o, pass 361), and the first one macOS
 * doesn't show leaves the one start-up notice the two share.
 */
import { homedir } from 'node:os'
import type { Logger } from '../app/logger'
import { macNotificationOptions, notificationsMissing } from '../app/mac-notify'
import type { DataPaths } from '../app/paths'
import { installedCopy } from '../app/runtime'
import type { Db } from '../db/connection'
import { bootLicence } from './boot'
import { setAppFocuser, setClipboardReader, setDesktopNotifier, type DesktopNotifier } from './runtime'

export interface LicenceStartup {
  db: Db
  paths: DataPaths
  log: Logger
  now: Date
}

/** A desktop notification as the licence's notices use it (Electron's Notification). */
export interface LicenceNotification {
  on(event: 'click', listener: () => void): unknown
  on(event: 'failed', listener: () => void): unknown
  show(): void
}

/** The part of Electron's Notification the licence's notices need. */
export interface LicenceNotificationClass {
  isSupported(): boolean
  new (options: { title: string; body: string; silent?: boolean }): LicenceNotification
}

/**
 * The licence's desktop notifier. On a Mac a notice adds
 * macNotificationOptions() for its severity (licence/runtime.ts; the
 * reminder passes the bell's, P9.76n), so only a 'danger' one, the grace
 * reminder, makes a sound; a 'failed' notice or isSupported() false calls
 * notificationsMissing(), whose one flag the deadline notices share.
 * Elsewhere the options are exactly { title, body } and nothing else is
 * listened to.
 */
export function licenceDesktopNotifier(Notification: LicenceNotificationClass, platform: NodeJS.Platform = process.platform): DesktopNotifier {
  return (notice) => {
    if (!Notification.isSupported()) {
      notificationsMissing(platform)
      return false
    }
    const n = new Notification({ title: notice.title, body: notice.body, ...macNotificationOptions(notice.severity, platform) })
    if (notice.onClick) n.on('click', notice.onClick)
    if (platform === 'darwin') n.on('failed', () => notificationsMissing(platform))
    n.show()
    return true
  }
}

/** May be async (reading the marker outside the data folder, for instance): start-up waits for it. */
export async function startLicence(ctx: LicenceStartup): Promise<void> {
  // Loaded here, not at the top, so the rest of the licence code stays importable under plain Node.
  const { app, Notification, clipboard } = await import('electron')
  const { getMainWindow } = await import('../app/window')
  const service = bootLicence({
    db: ctx.db,
    env: {
      platform: process.platform,
      home: homedir(),
      appData: app.getPath('appData'),
      dataRoot: ctx.paths.root,
      packaged: installedCopy(app),
      dataDirOverridden: !!process.env.AETERNA_DATA_DIR?.trim()
    },
    log: ctx.log
  })
  const s = service.status(ctx.now)
  const keys = s.configured ? 'keys can be checked' : 'no signing key is configured, so keys can’t be checked yet'
  ctx.log.info(
    `Licence: ${s.state}${s.licensedTo ? ` (${s.licensedTo})` : ''}, valid until ${s.validUntil ?? 'not set'}; ${keys}${s.development ? '; development keys accepted' : ''}.`
  )
  if (s.clockWarning) ctx.log.warn('This PC’s clock is behind a time the app has already seen; days are counted from that time.')

  setDesktopNotifier(licenceDesktopNotifier(Notification))
  setClipboardReader(() => clipboard.readText())
  setAppFocuser(() => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}
