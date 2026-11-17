/**
 * Start-up step 5: the licence. Reads the licence state from every copy on
 * this PC (healing any that were deleted), starts the trial on a first run,
 * seals the latest time seen and sets the gate the IPC registry asks; then
 * hands the reminder job Electron's desktop notifications and the Paste key
 * button the clipboard. Keep the signature: src/main/index.ts calls it.
 */
import { homedir } from 'node:os'
import type { Logger } from '../app/logger'
import type { DataPaths } from '../app/paths'
import { installedCopy } from '../app/runtime'
import type { Db } from '../db/connection'
import { bootLicence } from './boot'
import { setAppFocuser, setClipboardReader, setDesktopNotifier } from './runtime'

export interface LicenceStartup {
  db: Db
  paths: DataPaths
  log: Logger
  now: Date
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

  setDesktopNotifier((notice) => {
    if (!Notification.isSupported()) return false
    const n = new Notification({ title: notice.title, body: notice.body })
    if (notice.onClick) n.on('click', notice.onClick)
    n.show()
    return true
  })
  setClipboardReader(() => clipboard.readText())
  setAppFocuser(() => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}
